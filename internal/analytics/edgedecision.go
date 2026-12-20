package analytics

// EdgeDecision is a retrospective screen only. Neither this journal nor
// its chronological tail supplies a locked, independently collected test.
type EdgeDecision struct {
	Status          string   `json:"status"`
	Reasons         []string `json:"reasons"`
	PositiveWindows int      `json:"positiveWindows"`
	MinBlocks       int      `json:"minBlocks"`
	MinOOSBlocks    int      `json:"minOosBlocks"`
	MinOOSTrades    int      `json:"minOosTrades"`
	MinRetention    float64  `json:"minRetention"`
}

// The cutoffs below are screening heuristics, not calibrated test sizes.
// Keep the full-sample t test descriptive and never let it override OOS.
func screenEdge(
	edge EdgeStats,
	bootstrap BootstrapResult,
	wf WalkForwardResult,
	decomposition EdgeDecomposition,
) EdgeDecision {
	d := EdgeDecision{
		Status: "candidate", Reasons: []string{}, MinBlocks: 10,
		MinOOSBlocks: 2, MinOOSTrades: 10, MinRetention: 0.65,
	}
	for _, w := range wf.Windows {
		if w.ExpectancyR > 0 {
			d.PositiveWindows++
		}
	}
	oos := wf.OutOfSample
	switch {
	case edge.Verdict == EdgeVerdictInsufficient:
		d.Status, d.Reasons = "insufficient", []string{"sample"}
	case oos.Trades > 0 && oos.ExpectancyR <= 0 && wf.InSample.ExpectancyR > 0:
		d.Status, d.Reasons = "oos-failed", []string{"nonpositive-oos"}
	case edge.Verdict == EdgeVerdictEdge && wf.InSample.Trades > 0 && wf.InSample.ExpectancyR <= 0:
		d.Status, d.Reasons = "unstable", []string{"retention"}
	case edge.Verdict != EdgeVerdictEdge || edge.BreakevenRate == nil:
		d.Status, d.Reasons = "no-evidence", []string{"full-sample"}
	case bootstrap.Method != "trading-day-block" || bootstrap.Blocks < d.MinBlocks:
		d.Status, d.Reasons = "insufficient", []string{"day-blocks"}
	case oos.Blocks < d.MinOOSBlocks || oos.Trades < d.MinOOSTrades:
		d.Status, d.Reasons = "insufficient", []string{"holdout"}
	case bootstrap.ExpectancyR.Lower <= 0:
		d.Status, d.Reasons = "no-evidence", []string{"interval"}
	default:
		d.checkStability(wf, decomposition)
	}
	return d
}

func (d *EdgeDecision) checkStability(wf WalkForwardResult, decomposition EdgeDecomposition) {
	if wf.RetentionRatio == nil || *wf.RetentionRatio < d.MinRetention {
		d.Reasons = append(d.Reasons, "retention")
	}
	if d.PositiveWindows*2 <= len(wf.Windows) {
		d.Reasons = append(d.Reasons, "windows")
	}
	if wf.ParameterSensitivity != nil && wf.ParameterSensitivity.Shape == SensitivityKnifeEdge {
		d.Reasons = append(d.Reasons, "sensitivity")
	}
	if decomposition.ConcentrationFlag == ConcentrationConcentrated {
		d.Reasons = append(d.Reasons, "concentration")
	}
	if len(d.Reasons) != 0 {
		d.Status = "unstable"
	}
}
