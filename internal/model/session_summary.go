package model

// SessionSummary pairs a resumable session with its visible journal totals.
// FirstEntryTs belongs to the first trade by exit time, creation time and ID,
// not necessarily the earliest entry. Both timestamps are in seconds (even
// for live accounts) and have meaning only when TradeCount is nonzero.
type SessionSummary struct {
	Rewound    bool   `json:"rewound,omitempty"`
	StudyPhase string `json:"studyPhase,omitempty"`
	Sealed     bool   `json:"sealed,omitempty"`
	Session
	TradeCount   int     `json:"tradeCount"`
	GradedCount  int     `json:"gradedCount"`
	Wins         int     `json:"wins"`
	NetCents     int64   `json:"netCents"`
	WinRate      float64 `json:"winRate"`
	FirstEntryTs int64   `json:"firstEntryTs"`
	LastExitTs   int64   `json:"lastExitTs"`
}
