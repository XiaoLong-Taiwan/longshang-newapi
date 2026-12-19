package common

import (
	"errors"
	htmltemplate "html/template"
	"regexp"
	"slices"
	"strings"
	texttemplate "text/template"
)

type EmailTemplate struct {
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

const EmailTemplatesOptionKey = "EmailTemplates"

var emailTemplateVariables = map[string][]string{
	"verification":    {"SystemName", "Code", "Minutes"},
	"password_reset":  {"SystemName", "Link", "Minutes"},
	"security_notice": {"SystemName", "Event"},
	"email_binding":   {"SystemName", "Intro", "Code", "Minutes"},
	"general_notice":  {"SystemName", "Event"},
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
	templateValue, configured := configuredEmailTemplates()[kind]
	if !configured {
		return fallback.Subject, fallback.Body, nil
	}
	if !validEmailTemplateSource(kind, templateValue) {
		return "", "", errors.New("invalid email template")
	}
	subject, err := renderEmailSubject(templateValue.Subject, values)
	if err != nil {
		return "", "", err
	}
	subject = strings.TrimSpace(subject)
	if subject == "" || strings.ContainsAny(subject, "\r\n") {
		return "", "", errors.New("invalid email subject")
	}
	body, err := renderEmailBody(templateValue.Body, values)
	if err != nil {
		return "", "", err
	}
	return subject, body, nil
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
	variables, exists := emailTemplateVariables[kind]
	if !exists || strings.TrimSpace(value.Subject) == "" || strings.TrimSpace(value.Body) == "" ||
		len(value.Subject) > 500 || len(value.Body) > 20000 || strings.ContainsAny(value.Subject, "\r\n") {
		return false
	}
	for _, source := range []string{value.Subject, value.Body} {
		for _, match := range emailTemplateVariablePattern.FindAllStringSubmatch(source, -1) {
			if !slices.Contains(variables, match[1]) {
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
	for _, variable := range emailTemplateVariables[kind] {
		sample[variable] = "sample"
	}
	_, subjectErr := renderEmailSubject(value.Subject, sample)
	_, bodyErr := renderEmailBody(value.Body, sample)
	return subjectErr == nil && bodyErr == nil
}
