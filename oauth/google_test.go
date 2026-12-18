package oauth

import (
	"net/url"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/stretchr/testify/require"
)

func TestGoogleOAuthFlowRequiresCompleteConfiguration(t *testing.T) {
	previousSettings := *system_setting.GetGoogleSettings()
	previousAddress := system_setting.ServerAddress
	t.Cleanup(func() {
		*system_setting.GetGoogleSettings() = previousSettings
		system_setting.ServerAddress = previousAddress
	})

	*system_setting.GetGoogleSettings() = system_setting.GoogleSettings{Enabled: true, ClientId: "client"}
	system_setting.ServerAddress = "https://gateway.example.com"
	_, err := NewGoogleOAuthFlow()
	require.ErrorIs(t, err, ErrGoogleOAuthNotConfigured)
}

func TestGoogleAuthorizationURLUsesServerOwnedPKCEAndNonce(t *testing.T) {
	previousSettings := *system_setting.GetGoogleSettings()
	previousAddress := system_setting.ServerAddress
	t.Cleanup(func() {
		*system_setting.GetGoogleSettings() = previousSettings
		system_setting.ServerAddress = previousAddress
	})

	*system_setting.GetGoogleSettings() = system_setting.GoogleSettings{Enabled: true, ClientId: "client", ClientSecret: "secret"}
	system_setting.ServerAddress = "https://gateway.example.com"
	flow, err := NewGoogleOAuthFlow()
	require.NoError(t, err)
	parsed, err := url.Parse(flow.AuthorizationURL("state-token"))
	require.NoError(t, err)
	query := parsed.Query()
	require.Equal(t, "code", query.Get("response_type"))
	require.Equal(t, "S256", query.Get("code_challenge_method"))
	require.NotEmpty(t, query.Get("code_challenge"))
	require.NotEmpty(t, query.Get("nonce"))
	require.NotContains(t, flow.AuthorizationURL("state-token"), flow.CodeVerifier)
	require.True(t, strings.HasPrefix(flow.RedirectURI, "https://"))
}
