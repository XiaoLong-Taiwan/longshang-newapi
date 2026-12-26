package common

import (
	_ "embed"
	"errors"
	htmltemplate "html/template"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"strings"
	texttemplate "text/template"
	"unicode/utf8"
)

type EmailTemplate struct {
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

const EmailTemplatesOptionKey = "EmailTemplates"

//go:embed email_templates.json
var emailTemplateCatalogJSON []byte

type emailTemplateCatalogData struct {
	Layout            []string
	Header            []string
	Footer            []string
	BusinessStatement string
	Presets           map[string]struct {
		Subject   string
		Body      string
		Variables []string
	}
}

var emailTemplateCatalog = func() emailTemplateCatalogData {
	var catalog emailTemplateCatalogData
	if err := Unmarshal(emailTemplateCatalogJSON, &catalog); err != nil {
		panic(err)
	}
	return catalog
}()

var emailFrame = htmltemplate.Must(htmltemplate.New("email").Parse(strings.Join(emailTemplateCatalog.Layout, "\n")))
var emailHeader = htmltemplate.Must(htmltemplate.New("header").Parse(strings.Join(emailTemplateCatalog.Header, "\n")))
var emailFooter = htmltemplate.Must(htmltemplate.New("footer").Parse(strings.Join(emailTemplateCatalog.Footer, "\n")))

const EmailBrandingOptionKey = "EmailBranding"

type EmailBranding struct {
	LogoURL           string `json:"logo_url"`
	CompanyName       string `json:"company_name"`
	SupportEmail      string `json:"support_email"`
	BusinessStatement string `json:"business_statement"`
}

func ValidateEmailBranding(raw string) bool {
	var branding *EmailBranding
	return UnmarshalJsonStr(raw, &branding) == nil && branding != nil && branding.valid()
}

func (branding EmailBranding) valid() bool {
	if utf8.RuneCountInString(branding.CompanyName) > 200 || utf8.RuneCountInString(branding.BusinessStatement) > 4000 || len(branding.LogoURL) > 2048 || len(branding.SupportEmail) > 254 {
		return false
	}
	if branding.LogoURL != "" {
		parsed, err := url.Parse(branding.LogoURL)
		if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
			return false
		}
	}
	if branding.SupportEmail != "" {
		address, err := mail.ParseAddress(branding.SupportEmail)
		if err != nil || address.Address != branding.SupportEmail || strings.ContainsAny(branding.SupportEmail, "\r\n") {
			return false
		}
	}
	return true
}

// EmailBrandingSnapshot supplies the same defaults for all five templates.
func EmailBrandingSnapshot() EmailBranding {
	OptionMapRWMutex.RLock()
	raw, logo, server, systemName := OptionMap[EmailBrandingOptionKey], Logo, OptionMap["ServerAddress"], SystemName
	OptionMapRWMutex.RUnlock()
	var branding EmailBranding
	if UnmarshalJsonStr(raw, &branding) != nil || !branding.valid() {
		branding = EmailBranding{}
	}
	return branding.withSiteDefaults(logo, server, systemName)
}

func (branding EmailBranding) withSiteDefaults(logo, server, systemName string) EmailBranding {
	if branding.LogoURL == "" {
		if logo == "" {
			logo = "/logo.png"
		}
		base, err := url.Parse(server)
		image, imageErr := url.Parse(logo)
		if err == nil && imageErr == nil {
			resolved := base.ResolveReference(image)
			if (resolved.Scheme == "https" || resolved.Scheme == "http") && resolved.Hostname() != "" && resolved.User == nil {
				branding.LogoURL = resolved.String()
			}
		}
	}
	if branding.CompanyName == "" {
		branding.CompanyName = systemName
	}
	if branding.BusinessStatement == "" {
		branding.BusinessStatement = emailTemplateCatalog.BusinessStatement
	}
	return branding
}

var emailBodyOpen = regexp.MustCompile(`(?i)<body\b[^>]*>`)
var emailBodyClose = regexp.MustCompile(`(?i)</body\s*>`)

func (branding EmailBranding) frame(systemName, subject, body string) (string, error) {
	values := map[string]any{
		"SystemName": systemName,
		"Title":      subject,
		// Body has already passed through html/template or the localized HTML fallback.
		"Body":              htmltemplate.HTML(body),
		"LogoURL":           branding.LogoURL,
		"CompanyName":       branding.CompanyName,
		"SupportEmail":      branding.SupportEmail,
		"BusinessStatement": branding.BusinessStatement,
	}
	var header, footer strings.Builder
	if err := emailHeader.Execute(&header, values); err != nil {
		return "", err
	}
	if err := emailFooter.Execute(&footer, values); err != nil {
		return "", err
	}
	start := strings.ToLower(strings.TrimSpace(body))
	if strings.HasPrefix(start, "<html>") || strings.HasPrefix(start, "<html ") || strings.HasPrefix(start, "<!doctype html") {
		// Add shared branding inside existing documents without nesting HTML roots.
		opening := emailBodyOpen.FindStringIndex(body)
		closing := emailBodyClose.FindStringIndex(body)
		if opening != nil && closing != nil && closing[0] >= opening[1] {
			return body[:opening[1]] + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` + header.String() + "</table>" + body[opening[1]:closing[0]] + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` + footer.String() + "</table>" + body[closing[0]:], nil
		}
		// Documents without an explicit body use the shared frame below.
	}
	values["Header"], values["Footer"] = htmltemplate.HTML(header.String()), htmltemplate.HTML(footer.String())
	var rendered strings.Builder
	err := emailFrame.Execute(&rendered, values)
	return rendered.String(), err
}

var emailTemplateVariablePattern = regexp.MustCompile(`{{\.([A-Za-z][A-Za-z0-9]*)}}`)

func configuredEmailTemplates() map[string]EmailTemplate {
	OptionMapRWMutex.RLock()
	raw := OptionMap[EmailTemplatesOptionKey]
	OptionMapRWMutex.RUnlock()
	var configured map[string]EmailTemplate
	if raw == "" || UnmarshalJsonStr(raw, &configured) != nil {
		return nil
	}
	return configured
}

func RenderEmailTemplate(kind string, values map[string]any, fallback EmailTemplate) (string, string, error) {
	var draft *EmailTemplate
	if configured, ok := configuredEmailTemplates()[kind]; ok {
		draft = &configured
	}
	return renderEmailTemplate(kind, draft, values, fallback, EmailBrandingSnapshot())
}

// PreviewEmailTemplate renders an unsaved draft with synthetic data. A nil draft
// means the administrator reset this template, even if an override is saved.
func PreviewEmailTemplate(kind string, draft *EmailTemplate, branding EmailBranding) (EmailTemplate, error) {
	if !branding.valid() {
		return EmailTemplate{}, errors.New("invalid email branding")
	}
	OptionMapRWMutex.RLock()
	logo, server, systemName := Logo, OptionMap["ServerAddress"], SystemName
	OptionMapRWMutex.RUnlock()
	branding = branding.withSiteDefaults(logo, server, systemName)

	values := map[string]any{
		"SystemName": systemName,
		"Code":       "123456",
		"Minutes":    VerificationValidMinutes,
		"Link":       "https://example.invalid/user/reset",
		"Intro":      "請確認將此電子郵件地址綁定到您的帳戶。",
		"Event":      "密碼已修改",
	}
	// General notices normally carry their own localized subject and HTML.
	fallback := EmailTemplate{}
	if kind == "general_notice" {
		values["Event"] = "本次服務維護已完成，您可以繼續使用服務。"
		fallback = EmailTemplate{Subject: systemName + " 服務通知", Body: "<p>本次服務維護已完成，您可以繼續使用服務。</p>"}
	}
	subject, body, err := renderEmailTemplate(kind, draft, values, fallback, branding)
	if err != nil {
		return EmailTemplate{}, err
	}
	return EmailTemplate{Subject: subject, Body: body}, nil
}

func renderEmailTemplate(kind string, draft *EmailTemplate, values map[string]any, fallback EmailTemplate, branding EmailBranding) (string, string, error) {
	if draft == nil {
		preset, exists := emailTemplateCatalog.Presets[kind]
		if !exists {
			return "", "", errors.New("invalid email template")
		}
		draft = &EmailTemplate{Subject: preset.Subject, Body: preset.Body}
		if kind == "general_notice" {
			systemName, _ := values["SystemName"].(string)
			body, err := branding.frame(systemName, fallback.Subject, fallback.Body)
			return fallback.Subject, body, err
		}
	}
	if !validEmailTemplateSource(kind, *draft) {
		return "", "", errors.New("invalid email template")
	}
	subject, err := renderEmailSubject(draft.Subject, values)
	if err != nil {
		return "", "", err
	}
	subject = strings.TrimSpace(subject)
	if subject == "" || strings.ContainsAny(subject, "\r\n") {
		return "", "", errors.New("invalid email subject")
	}
	body, err := renderEmailBody(draft.Body, values)
	if err != nil {
		return "", "", err
	}
	systemName, _ := values["SystemName"].(string)
	body, err = branding.frame(systemName, subject, body)
	return subject, body, err
}

func renderEmailSubject(source string, values map[string]any) (string, error) {
	tmpl, err := texttemplate.New("subject").Option("missingkey=error").Parse(source)
	if err != nil {
		return "", err
	}
	var rendered strings.Builder
	if err := tmpl.Execute(&rendered, values); err != nil {
		return "", err
	}
	return rendered.String(), nil
}

func renderEmailBody(source string, values map[string]any) (string, error) {
	tmpl, err := htmltemplate.New("body").Option("missingkey=error").Parse(source)
	if err != nil {
		return "", err
	}
	var rendered strings.Builder
	if err := tmpl.Execute(&rendered, values); err != nil {
		return "", err
	}
	return rendered.String(), nil
}

func validEmailTemplateSource(kind string, value EmailTemplate) bool {
	preset, exists := emailTemplateCatalog.Presets[kind]
	if !exists || strings.TrimSpace(value.Subject) == "" || strings.TrimSpace(value.Body) == "" ||
		len(value.Subject) > 500 || len(value.Body) > 20000 || strings.ContainsAny(value.Subject, "\r\n") {
		return false
	}
	for _, source := range []string{value.Subject, value.Body} {
		for _, match := range emailTemplateVariablePattern.FindAllStringSubmatch(source, -1) {
			if !slices.Contains(preset.Variables, match[1]) {
				return false
			}
		}
		if strings.Contains(emailTemplateVariablePattern.ReplaceAllString(source, ""), "{{") {
			return false
		}
	}
	return true
}

func ValidateEmailTemplate(kind string, value EmailTemplate) bool {
	if !validEmailTemplateSource(kind, value) {
		return false
	}
	sample := make(map[string]any)
	for _, variable := range emailTemplateCatalog.Presets[kind].Variables {
		sample[variable] = "sample"
	}
	_, subjectErr := renderEmailSubject(value.Subject, sample)
	_, bodyErr := renderEmailBody(value.Body, sample)
	return subjectErr == nil && bodyErr == nil
}
