package model

import "encoding/json"

type ProtectionAdjustment struct {
	Role       string `json:"role"` // "stopLoss" | "takeProfit"
	Ts         int64  `json:"ts"`
	PriceTicks int64  `json:"priceTicks"`
}

// Trade persists net P&L and the original per-close execution ledger.
// Nil amounts distinguish legacy grid-only records from zero friction.
type Trade struct {
	Context                json.RawMessage        `json:"context,omitempty"`
	FillTickValueCents     int64                  `json:"fillTickValueCents,omitempty"`
	EntryCostCents         *int64                 `json:"entryCostCents,omitempty"`
	InitialRiskCents       *int64                 `json:"initialRiskCents,omitempty"`
	StopSlippageCents      *int64                 `json:"stopSlippageCents,omitempty"`
	Ambiguous              bool                   `json:"ambiguous,omitempty"`
	ID                     string                 `json:"id"`
	SessionID              string                 `json:"sessionId"`
	Symbol                 string                 `json:"symbol"`
	Side                   string                 `json:"side"` // "long" | "short"
	Qty                    int64                  `json:"qty"`
	EntryTs                int64                  `json:"entryTs"`
	EntryPriceTicks        int64                  `json:"entryPriceTicks"`
	ExitTs                 int64                  `json:"exitTs"`
	ExitPriceTicks         int64                  `json:"exitPriceTicks"`
	RealizedCents          int64                  `json:"realizedCents"`
	FeesCents              int64                  `json:"feesCents"`
	MfeTicks               int64                  `json:"mfeTicks"`
	MaeTicks               int64                  `json:"maeTicks"`
	RMultiple              *float64               `json:"rMultiple"` // nil when not computable (e.g. no stop distance)
	InitialStopTicks       *int64                 `json:"initialStopTicks"`
	InitialTakeProfitTicks *int64                 `json:"initialTakeProfitTicks"`
	ProtectionAdjustments  []ProtectionAdjustment `json:"protectionAdjustments"`
	ExitReason             string                 `json:"exitReason"`
	CreatedAt              int64                  `json:"createdAt"`
}
