package analytics

import (
	"context"
)

// bootstrapCancellationCheckInterval is how often (in iterations) a long
// bootstrap run checks ctx for cancellation — frequent enough that a
// canceled request stops promptly, infrequent enough that the check
// itself is not the bottleneck at 50,000 iterations.
const bootstrapCancellationCheckInterval = 100

// ConfidenceInterval is a [Lower,Upper] interval around Median.
type ConfidenceInterval struct {
	Median float64 `json:"median"`
	Lower  float64 `json:"lower"`
	Upper  float64 `json:"upper"`
}

// BootstrapResult contains intervals for expectancy and cumulative-R
// drawdown. TradeRSharpe is the unannualized mean/sampling-standard-
// deviation ratio on trade R values, with a zero benchmark; it is nil when
// every bootstrap sample has undefined variance.
type BootstrapResult struct {
	Method       string              `json:"method"`
	Blocks       int                 `json:"blocks"`
	ExpectancyR  ConfidenceInterval  `json:"expectancyR"`
	MaxDrawdownR ConfidenceInterval  `json:"maxDrawdownR"`
	TradeRSharpe *ConfidenceInterval `json:"tradeRSharpe"`
	Iterations   int                 `json:"iterations"`
	Confidence   float64             `json:"confidence"`
	Seed         int64               `json:"seed"`
}

// BootstrapOptions includes the resolved seed so a report is reproducible.
type BootstrapOptions struct {
	Iterations *int
	Confidence *float64
	Seed       int64
}

const (
	bootstrapDefaultIterations = 10_000
	bootstrapMinIterations     = 100
	bootstrapMaxIterations     = 50_000
	bootstrapDefaultConfidence = 0.9
	bootstrapMinConfidence     = 0.5
	bootstrapMaxConfidence     = 0.99
)

func sharpeOf(values []float64) (float64, bool) {
	if len(values) < 2 {
		return 0, false
	}
	deviation := sampleStdDev(values)
	if deviation == 0 {
		return 0, false
	}
	return average(values) / deviation, true
}

// BootstrapAnalytics resamples values (with replacement) Iterations times,
// computing expectancy/maxDrawdown/sharpe on each resample, then reports
// the Confidence-level interval for each. Deterministic: the same
// values+Seed always produce byte-identical output. ctx is checked for
// cancellation every bootstrapCancellationCheckInterval iterations — a
// canceled request returns ctx.Err() promptly instead of finishing all
// 50,000 possible iterations first.
func BootstrapAnalytics(ctx context.Context, values []float64, opts BootstrapOptions) (BootstrapResult, error) {
	return bootstrapBlocks(ctx, finiteFloats(values), nil, opts)
}

// Each draw selects one intact block. Variable-length days must not be
// truncated or averaged with equal weight: the estimand is R per close.
func bootstrapBlocks(
	ctx context.Context,
	r []float64,
	blocks []edgeBoundary,
	opts BootstrapOptions,
) (BootstrapResult, error) {
	iterations := bootstrapDefaultIterations
	if opts.Iterations != nil {
		iterations = *opts.Iterations
	}
	if iterations < bootstrapMinIterations {
		iterations = bootstrapMinIterations
	}
	if iterations > bootstrapMaxIterations {
		iterations = bootstrapMaxIterations
	}

	confidence := bootstrapDefaultConfidence
	if opts.Confidence != nil {
		confidence = *opts.Confidence
	}
	if confidence < bootstrapMinConfidence {
		confidence = bootstrapMinConfidence
	}
	if confidence > bootstrapMaxConfidence {
		confidence = bootstrapMaxConfidence
	}

	result := BootstrapResult{
		Method: "trade-iid", Blocks: len(r), Iterations: iterations, Confidence: confidence, Seed: opts.Seed,
	}
	if len(blocks) != 0 {
		result.Method, result.Blocks = "trading-day-block", len(blocks)
	}
	if len(r) == 0 {
		return result, nil
	}
	if result.Blocks == 1 {
		// A single block always draws exactly the observed path.
		constant := func(v float64) ConfidenceInterval {
			return ConfidenceInterval{Lower: v, Median: v, Upper: v}
		}
		result.ExpectancyR = constant(average(r))
		result.MaxDrawdownR = constant(maxDrawdownOfSeries(r))
		if sharpe, ok := sharpeOf(r); ok {
			interval := constant(sharpe)
			result.TradeRSharpe = &interval
		}
		return result, ctx.Err()
	}

	rng := newSeededRandom(opts.Seed)
	expectancy := make([]float64, iterations)
	drawdown := make([]float64, iterations)
	sharpeValues := make([]float64, 0, iterations)
	sample := make([]float64, 0, len(r))
	for iteration := 0; iteration < iterations; iteration++ {
		if iteration%bootstrapCancellationCheckInterval == 0 {
			if err := ctx.Err(); err != nil {
				return BootstrapResult{}, err
			}
		}
		sample = sample[:0]
		for range result.Blocks {
			idx := int(rng.next() * float64(result.Blocks))
			if len(blocks) == 0 {
				sample = append(sample, r[idx])
				continue
			}
			start := 0
			if idx > 0 {
				start = blocks[idx-1].end
			}
			sample = append(sample, r[start:blocks[idx].end]...)
		}
		expectancy[iteration] = average(sample)
		drawdown[iteration] = maxDrawdownOfSeries(sample)
		if sharpe, ok := sharpeOf(sample); ok {
			sharpeValues = append(sharpeValues, sharpe)
		}
	}

	result.ExpectancyR = confidenceIntervalOf(expectancy, confidence)
	result.MaxDrawdownR = confidenceIntervalOf(drawdown, confidence)
	if len(sharpeValues) > 0 {
		interval := confidenceIntervalOf(sharpeValues, confidence)
		result.TradeRSharpe = &interval
	}
	return result, nil
}
