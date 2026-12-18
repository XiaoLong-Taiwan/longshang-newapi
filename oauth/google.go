package oauth

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"
)

const GoogleOAuthFlowContextKey = "google_oauth_flow"

var ErrGoogleOAuthNotConfigured = errors.New("Google OAuth is not configured or enabled. Please contact your administrator.")
var ErrGoogleOAuthFailed = errors.New("Google authorization failed. Please try again.")

type GoogleOAuthFlow struct {
	CodeVerifier string
	Nonce        string
	ClientID     string
	RedirectURI  string
}

func NewGoogleOAuthFlow() (*GoogleOAuthFlow, error) {
	settings := system_setting.GetGoogleSettings()
	if !settings.Enabled || strings.TrimSpace(settings.ClientId) == "" || strings.TrimSpace(settings.ClientSecret) == "" {
		return nil, ErrGoogleOAuthNotConfigured
	}
	redirectURI := strings.TrimRight(system_setting.ServerAddress, "/") + "/oauth/google"
	parsed, err := url.Parse(redirectURI)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, ErrGoogleOAuthNotConfigured
	}
	nonceBytes := make([]byte, 24)
	if _, err := rand.Read(nonceBytes); err != nil {
		return nil, err
	}
	return &GoogleOAuthFlow{CodeVerifier: oauth2.GenerateVerifier(), Nonce: hex.EncodeToString(nonceBytes), ClientID: strings.TrimSpace(settings.ClientId), RedirectURI: redirectURI}, nil
}

func (flow *GoogleOAuthFlow) AuthorizationURL(state string) string {
	values := url.Values{"client_id": {flow.ClientID}, "redirect_uri": {flow.RedirectURI}, "response_type": {"code"}, "scope": {"openid profile email"}, "state": {state}, "code_challenge": {oauth2.S256ChallengeFromVerifier(flow.CodeVerifier)}, "code_challenge_method": {"S256"}, "nonce": {flow.Nonce}, "access_type": {"online"}}
	return "https://accounts.google.com/o/oauth2/v2/auth?" + values.Encode()
}

func init() {
	Register("google", &GoogleProvider{})
}

// GoogleProvider implements Google's OpenID Connect authorization-code flow.
// Google has its own identity column so its subject namespace cannot collide
// with a separately configured OIDC provider.
type GoogleProvider struct{ keys oidc.KeySet }

func (p *GoogleProvider) keySet() oidc.KeySet {
	if p.keys != nil {
		return p.keys
	}
	return oidc.NewRemoteKeySet(context.Background(), "https://www.googleapis.com/oauth2/v3/certs")
}

func (p *GoogleProvider) GetName() string { return "Google" }
func (p *GoogleProvider) IsEnabled() bool {
	settings := system_setting.GetGoogleSettings()
	return settings.Enabled && settings.ClientId != "" && settings.ClientSecret != ""
}
func (p *GoogleProvider) ExchangeToken(ctx context.Context, code string, c *gin.Context) (*OAuthToken, error) {
	if code == "" {
		return nil, NewOAuthError(common.NewMessage(msgInvalidCode))
	}
	settings := system_setting.GetGoogleSettings()
	value, ok := c.Get(GoogleOAuthFlowContextKey)
	flow, valid := value.(*GoogleOAuthFlow)
	if !ok || !valid || flow == nil || flow.CodeVerifier == "" || flow.ClientID != strings.TrimSpace(settings.ClientId) {
		return nil, ErrGoogleOAuthFailed
	}
	values := url.Values{}
	values.Set("client_id", settings.ClientId)
	values.Set("client_secret", settings.ClientSecret)
	values.Set("code", code)
	values.Set("grant_type", "authorization_code")
	values.Set("redirect_uri", flow.RedirectURI)
	values.Set("code_verifier", flow.CodeVerifier)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(values.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, NewOAuthErrorWithRaw(common.NewMessage(msgConnectFailed, map[string]any{"provider": "Google"}), err.Error())
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, ErrGoogleOAuthFailed
	}
	var response struct {
		AccessToken string `json:"access_token"`
		TokenType   string `json:"token_type"`
		IDToken     string `json:"id_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := common.DecodeJson(io.LimitReader(res.Body, 1<<20), &response); err != nil {
		return nil, err
	}
	if response.AccessToken == "" || response.IDToken == "" {
		return nil, NewOAuthError(common.NewMessage(msgTokenFailed, map[string]any{"provider": "Google"}))
	}
	return &OAuthToken{AccessToken: response.AccessToken, TokenType: response.TokenType, IDToken: response.IDToken, ExpiresIn: response.ExpiresIn, ClientID: flow.ClientID, Nonce: flow.Nonce}, nil
}
func (p *GoogleProvider) GetUserInfo(ctx context.Context, token *OAuthToken) (*OAuthUser, error) {
	if token == nil || token.IDToken == "" || token.ClientID == "" {
		return nil, ErrGoogleOAuthFailed
	}
	verifier := oidc.NewVerifier("https://accounts.google.com", p.keySet(), &oidc.Config{ClientID: token.ClientID, SupportedSigningAlgs: []string{oidc.RS256}})
	verified, err := verifier.Verify(ctx, token.IDToken)
	if err != nil {
		return nil, ErrGoogleOAuthFailed
	}
	var claims map[string]any
	if err := verified.Claims(&claims); err != nil {
		return nil, ErrGoogleOAuthFailed
	}
	subject, _ := claims["sub"].(string)
	email, _ := claims["email"].(string)
	emailVerified, _ := claims["email_verified"].(bool)
	nonce, _ := claims["nonce"].(string)
	if subject == "" || email == "" || !emailVerified || nonce != token.Nonce {
		return nil, ErrGoogleOAuthFailed
	}
	name, _ := claims["name"].(string)
	username, _ := claims["preferred_username"].(string)
	if strings.TrimSpace(username) == "" {
		username = strings.Split(email, "@")[0]
	}
	return &OAuthUser{ProviderUserID: subject, Username: username, DisplayName: name, Email: email}, nil
}
func (p *GoogleProvider) IsUserIDTaken(id string) bool { return model.IsGoogleIdAlreadyTaken(id) }
func (p *GoogleProvider) FillUserByProviderID(user *model.User, id string) error {
	user.GoogleId = id
	return user.FillUserByGoogleId()
}
func (p *GoogleProvider) SetProviderUserID(user *model.User, id string) { user.GoogleId = id }
func (p *GoogleProvider) GetProviderPrefix() string                     { return "google_" }
func (p *GoogleProvider) ProviderUserIDColumn() string                  { return "google_id" }
