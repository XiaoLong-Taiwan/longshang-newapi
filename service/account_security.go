package service

import (
	"fmt"
	"html"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

func UnbindAccountOAuth(identity AuthIdentity, providerID int) error {
	enabled := model.AccountLoginMethods{
		Password: common.PasswordLoginEnabled,
		Passkey:  system_setting.PasskeySettingsSnapshot().Enabled,
		WeChat:   common.WeChatAuthEnabled,
	}
	for _, provider := range oauth.GetAllProviders() {
		if !provider.IsEnabled() {
			continue
		}
		if custom, ok := provider.(*oauth.GenericOAuthProvider); ok {
			enabled.CustomProviderIDs = append(enabled.CustomProviderIDs, custom.GetProviderId())
		} else {
			enabled.OAuthColumns = append(enabled.OAuthColumns, provider.ProviderUserIDColumn())
		}
	}
	return model.UnbindUserOAuthForSession(identity, providerID, enabled)
}

// AccountMailLanguage keeps the existing caller contract without looking up
// UI language preferences for mail that always uses the site templates.
func AccountMailLanguage(_ *gin.Context, _ int) string {
	return EmailLanguage
}

// NotifyAccountSecurityChange never includes credentials or tokens. The caller
// records delivery failure independently from the already-committed change.
// eventKey names the change. Account notices use the Traditional Chinese
// email templates. The language parameter remains for existing callers.
func NotifyAccountSecurityChange(_, email, eventKey string, eventArgs ...map[string]any) error {
	if email == "" {
		return nil
	}
	event := i18n.Translate(EmailLanguage, eventKey, eventArgs...)
	subject := i18n.Translate(EmailLanguage, i18n.MsgEmailSecurityNoticeSubject, map[string]any{"SystemName": common.SystemName})
	fallbackContent := fmt.Sprintf(`<div class="email-highlight" style="margin:0 0 20px;padding:16px;border:1px solid #dedede;border-left:3px solid #1d4ed8;border-radius:8px;background-color:#f5f5f5;">%s</div><p>%s</p>`,
		i18n.Translate(EmailLanguage, i18n.MsgEmailSecurityNoticeChanged, map[string]any{"Event": html.EscapeString(event)}),
		i18n.Translate(EmailLanguage, i18n.MsgEmailSecurityNoticeAdvice))
	renderedSubject, content, err := common.RenderEmailTemplate("security_notice", map[string]any{"SystemName": common.SystemName, "Event": event}, common.EmailTemplate{Subject: subject, Body: fallbackContent})
	if err != nil {
		content = fallbackContent
	}
	if renderedSubject != "" {
		subject = renderedSubject
	}
	return common.SendEmail(subject, email, content)
}
