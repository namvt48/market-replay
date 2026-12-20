package model

// ReplayBranch identifies the shared prefix. Only subsequent exits are comparable.
type ReplayBranch struct {
	Session
	ParentID       string `json:"parentId"`
	ForkTs         int64  `json:"forkTs"`
	BaselineCount  int    `json:"baselineCount"`
	BaselineEquity int64  `json:"baselineEquity"`
}
