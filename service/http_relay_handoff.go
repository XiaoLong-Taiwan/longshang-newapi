package service

import "context"

type httpRelayHandoffKey struct{}
type HTTPRelayHandoff func(context.Context) error

func WithHTTPRelayHandoff(ctx context.Context, handoff HTTPRelayHandoff) context.Context {
	return context.WithValue(ctx, httpRelayHandoffKey{}, handoff)
}

func HTTPRelayHandoffFromContext(ctx context.Context) HTTPRelayHandoff {
	handoff, _ := ctx.Value(httpRelayHandoffKey{}).(HTTPRelayHandoff)
	return handoff
}
