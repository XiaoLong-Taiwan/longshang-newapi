package common

import (
	"bufio"
	"crypto/rand"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"math/big"
	"net"
	"net/smtp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEmailTemplateRendering(t *testing.T) {
	OptionMapRWMutex.Lock()
	previous := OptionMap
	OptionMap = map[string]string{EmailTemplatesOptionKey: "{}"}
	OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		OptionMapRWMutex.Lock()
		defer OptionMapRWMutex.Unlock()
		OptionMap = previous
	})
	fallback := EmailTemplate{Subject: "本地化標題", Body: "<p>本地化原文 {{literal}}</p>"}
	subject, body, err := RenderEmailTemplate("general_notice", nil, fallback)
	require.NoError(t, err)
	require.Equal(t, fallback.Subject, subject)
	require.Contains(t, body, fallback.Body)
	require.Contains(t, body, `border-radius:8px`)
	require.Contains(t, body, `class="email-card"`)
	templates := map[string]EmailTemplate{"verification": {Subject: "{{.SystemName}} code", Body: "<p>{{.Code}}</p>"}}
	raw, err := Marshal(templates)
	require.NoError(t, err)
	OptionMapRWMutex.Lock()
	OptionMap[EmailTemplatesOptionKey] = string(raw)
	OptionMapRWMutex.Unlock()
	subject, body, err = RenderEmailTemplate("verification", map[string]any{"SystemName": "Example", "Code": "<123>&"}, fallback)
	require.NoError(t, err)
	require.Equal(t, "Example code", subject)
	require.Contains(t, body, "<p>&lt;123&gt;&amp;</p>")
	require.NotContains(t, body, "{{.Body}}")
	_, _, err = RenderEmailTemplate("verification", map[string]any{"SystemName": "Example"}, fallback)
	require.Error(t, err)
}

func TestEmailTemplateCatalog(t *testing.T) {
	var catalog struct{ Presets map[string]EmailTemplate }
	require.NoError(t, Unmarshal(emailTemplateCatalogJSON, &catalog))
	for kind, preset := range catalog.Presets {
		t.Run(kind, func(t *testing.T) {
			require.True(t, ValidateEmailTemplate(kind, preset))
			values := map[string]any{
				"SystemName": "Example <img src=x>", "Code": "123456", "Minutes": 10,
				"Link":  "https://example.com/user/reset?email=user%40example.com&token=sample-token",
				"Event": "Account <script>alert(1)</script> updated", "Intro": "Verify your new email address",
			}
			body, err := renderEmailBody(preset.Body, values)
			require.NoError(t, err)
			body, err = EmailBrandingSnapshot().frame(values["SystemName"].(string), "A <custom> title", body)
			require.NoError(t, err)
			require.Contains(t, body, "Example &lt;img src=x&gt;")
			require.Contains(t, body, "A &lt;custom&gt; title")
			require.NotContains(t, body, "<script>")
			require.NotContains(t, body, "{{.")
			if kind == "verification" || kind == "email_binding" {
				require.Contains(t, body, "123456")
			}
			if kind == "password_reset" {
				require.Contains(t, body, "sample-token")
				require.Contains(t, body, `class="email-action"`)
			}
		})
	}
	document := "<!doctype html><html><body>Custom full document {{literal}}</body></html>"
	framed, err := EmailBrandingSnapshot().frame("Example", "Title", document)
	require.NoError(t, err)
	require.Contains(t, framed, "Custom full document {{literal}}")
	require.Contains(t, framed, "本郵件由系統自動發送")
	require.Equal(t, 1, strings.Count(framed, "<html>"))
}

func TestEmailBranding(t *testing.T) {
	OptionMapRWMutex.Lock()
	previous, previousLogo := OptionMap, Logo
	OptionMap = map[string]string{EmailTemplatesOptionKey: "{}", "ServerAddress": "https://example.com"}
	Logo = "/brand.png"
	OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		OptionMapRWMutex.Lock()
		defer OptionMapRWMutex.Unlock()
		OptionMap, Logo = previous, previousLogo
	})
	require.Equal(t, "https://example.com/brand.png", EmailBrandingSnapshot().LogoURL)
	for _, raw := range []string{`null`, `{"logo_url":"javascript:alert(1)"}`, `{"logo_url":"https://user:password@example.com/logo.png"}`, `{"support_email":"Name <a@example.com>"}`} {
		require.False(t, ValidateEmailBranding(raw), raw)
	}
	branding := EmailBranding{LogoURL: "https://example.com/mail.png", CompanyName: "商務 <公司>", SupportEmail: "help@example.com", BusinessStatement: "服務條款 <script>alert(1)</script>"}
	encoded, err := Marshal(branding)
	require.NoError(t, err)
	require.True(t, ValidateEmailBranding(string(encoded)))
	OptionMap[EmailBrandingOptionKey] = string(encoded)
	for kind := range emailTemplateCatalog.Presets {
		subject, body, err := RenderEmailTemplate(kind, map[string]any{"SystemName": "網站", "Code": "123456", "Minutes": 10, "Link": "https://example.com/reset", "Intro": "請確認電子郵件地址。", "Event": "密碼已更新"}, EmailTemplate{Subject: "服務通知", Body: "<p>服務通知內容</p>"})
		require.NoError(t, err, kind)
		require.NotContains(t, subject, "verification")
		require.Contains(t, body, "https://example.com/mail.png")
		require.Contains(t, body, "商務 &lt;公司&gt;")
		require.Contains(t, body, "mailto:help@example.com")
		require.Contains(t, body, "&lt;script&gt;")
		require.NotContains(t, body, "<script>")
		require.NotContains(t, body, "{{.")
	}
}

func TestEmailTemplatePreview(t *testing.T) {
	OptionMapRWMutex.Lock()
	previous, previousLogo, previousName := OptionMap, Logo, SystemName
	OptionMap = map[string]string{
		EmailTemplatesOptionKey: `{"verification":{"subject":"Saved subject","body":"Saved content"}}`,
		EmailBrandingOptionKey:  `{"logo_url":"https://example.com/saved.png","company_name":"Saved company"}`,
		"ServerAddress":         "https://example.com",
		"SMTPToken":             "private-smtp-value",
	}
	Logo, SystemName = "/website.png", "網站 & 品牌"
	OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		OptionMapRWMutex.Lock()
		defer OptionMapRWMutex.Unlock()
		OptionMap, Logo, SystemName = previous, previousLogo, previousName
	})

	for kind := range emailTemplateCatalog.Presets {
		t.Run(kind, func(t *testing.T) {
			preview, err := PreviewEmailTemplate(kind, nil, EmailBranding{})
			require.NoError(t, err)
			assert.Contains(t, preview.Subject, "網站 & 品牌")
			assert.Contains(t, preview.Body, `class="email-card"`)
			assert.Contains(t, preview.Body, "https://example.com/website.png")
			assert.Contains(t, preview.Body, "網站 &amp; 品牌")
			assert.Contains(t, preview.Body, "本郵件由系統自動發送")
			assert.NotContains(t, preview.Body, "private-smtp-value")
			assert.NotContains(t, preview.Body, "Saved")
			assert.NotContains(t, preview.Body, "{{.")
			switch kind {
			case "verification", "email_binding":
				assert.Contains(t, preview.Body, "123456")
			case "password_reset":
				assert.Contains(t, preview.Body, "https://example.invalid/user/reset")
				assert.NotContains(t, preview.Body, "token=")
			case "security_notice":
				assert.Contains(t, preview.Body, "密碼已修改")
			case "general_notice":
				assert.Contains(t, preview.Body, "服務維護")
			}
		})
	}

	branding := EmailBranding{CompanyName: "商務 <公司>", LogoURL: "https://example.com/mail.png", SupportEmail: "help@example.com", BusinessStatement: "服務條款適用。"}
	draft := EmailTemplate{Subject: "{{.SystemName}} 範例", Body: `<!doctype html><html><body class="notice"><p>{{.Code}}</p></body></html>`}
	preview, err := PreviewEmailTemplate("verification", &draft, branding)
	require.NoError(t, err)
	assert.Equal(t, "網站 & 品牌 範例", preview.Subject)
	assert.Equal(t, 1, strings.Count(preview.Body, "<html>"))
	assert.Contains(t, preview.Body, "商務 &lt;公司&gt;")
	assert.Contains(t, preview.Body, "mailto:help@example.com")
	assert.Contains(t, preview.Body, "服務條款適用。")
	assert.Contains(t, preview.Body, "https://example.com/mail.png")
	assert.Contains(t, preview.Body, "<p>123456</p>")
	assert.Equal(t, "https://example.com/saved.png", EmailBrandingSnapshot().LogoURL)
	assert.Equal(t, "Saved subject", configuredEmailTemplates()["verification"].Subject)

	templates, err := Marshal(map[string]EmailTemplate{"verification": draft})
	require.NoError(t, err)
	brand, err := Marshal(branding)
	require.NoError(t, err)
	OptionMapRWMutex.Lock()
	OptionMap[EmailTemplatesOptionKey] = string(templates)
	OptionMap[EmailBrandingOptionKey] = string(brand)
	OptionMapRWMutex.Unlock()
	subject, body, err := RenderEmailTemplate("verification", map[string]any{"SystemName": SystemName, "Code": "123456"}, EmailTemplate{})
	require.NoError(t, err)
	assert.Equal(t, preview, EmailTemplate{Subject: subject, Body: body})

	for _, tc := range []struct {
		kind     string
		draft    *EmailTemplate
		branding EmailBranding
	}{
		{"unknown", nil, EmailBranding{}},
		{"verification", &EmailTemplate{Subject: "Test", Body: "{{.Link}}"}, EmailBranding{}},
		{"verification", &EmailTemplate{Subject: "Test\r\nOther", Body: "Test"}, EmailBranding{}},
		{"verification", nil, EmailBranding{LogoURL: "http://example.com/invalid.png"}},
	} {
		result, err := PreviewEmailTemplate(tc.kind, tc.draft, tc.branding)
		assert.Error(t, err)
		assert.Empty(t, result)
	}
}

type fakeSMTPServer struct {
	listener          net.Listener
	host              string
	port              int
	cert              tls.Certificate
	advertiseSTARTTLS bool
	authMechanisms    []string
	messages          chan string
	authCommands      chan string
	startTLSCommands  chan string
}

func newFakeSMTPServer(t *testing.T) *fakeSMTPServer {
	return newFakeSMTPServerWithSTARTTLSAdvertisement(t, true)
}

func newFakeSMTPServerWithSTARTTLSAdvertisement(t *testing.T, advertiseSTARTTLS bool) *fakeSMTPServer {
	t.Helper()

	cert, err := newTestTLSCertificate()
	require.NoError(t, err)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)

	host, portText, err := net.SplitHostPort(listener.Addr().String())
	require.NoError(t, err)
	port, err := strconv.Atoi(portText)
	require.NoError(t, err)

	server := &fakeSMTPServer{
		listener:          listener,
		host:              host,
		port:              port,
		cert:              cert,
		advertiseSTARTTLS: advertiseSTARTTLS,
		authMechanisms:    []string{"PLAIN", "LOGIN"},
		messages:          make(chan string, 1),
		authCommands:      make(chan string, 1),
		startTLSCommands:  make(chan string, 1),
	}
	go server.serve()
	return server
}

func newFakeImplicitTLSSMTPServer(t *testing.T) *fakeSMTPServer {
	t.Helper()

	cert, err := newTestTLSCertificate()
	require.NoError(t, err)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)

	host, portText, err := net.SplitHostPort(listener.Addr().String())
	require.NoError(t, err)
	port, err := strconv.Atoi(portText)
	require.NoError(t, err)

	server := &fakeSMTPServer{
		listener:          tls.NewListener(listener, &tls.Config{Certificates: []tls.Certificate{cert}}),
		host:              host,
		port:              port,
		cert:              cert,
		advertiseSTARTTLS: false,
		authMechanisms:    []string{"PLAIN", "LOGIN"},
		messages:          make(chan string, 1),
		authCommands:      make(chan string, 1),
		startTLSCommands:  make(chan string, 1),
	}
	go server.serve()
	return server
}

func (s *fakeSMTPServer) close() {
	_ = s.listener.Close()
}

func (s *fakeSMTPServer) serve() {
	conn, err := s.listener.Accept()
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))

	rw := bufio.NewReadWriter(bufio.NewReader(conn), bufio.NewWriter(conn))
	if err := writeSMTPLine(rw, "220 fake.smtp.local ESMTP"); err != nil {
		return
	}

	encrypted := false
	for {
		line, err := rw.ReadString('\n')
		if err != nil {
			return
		}
		command := strings.TrimRight(line, "\r\n")
		upperCommand := strings.ToUpper(command)

		switch {
		case strings.HasPrefix(upperCommand, "EHLO"):
			if err := writeSMTPLine(rw, "250-fake.smtp.local"); err != nil {
				return
			}
			if !encrypted && s.advertiseSTARTTLS {
				if err := writeSMTPLine(rw, "250-STARTTLS"); err != nil {
					return
				}
			}
			if len(s.authMechanisms) > 0 {
				if err := writeSMTPLine(rw, "250 AUTH "+strings.Join(s.authMechanisms, " ")); err != nil {
					return
				}
			} else if err := writeSMTPLine(rw, "250 8BITMIME"); err != nil {
				return
			}
		case upperCommand == "STARTTLS":
			if encrypted || !s.advertiseSTARTTLS {
				if err := writeSMTPLine(rw, "502 5.5.1 STARTTLS not supported"); err != nil {
					return
				}
				continue
			}
			select {
			case s.startTLSCommands <- command:
			default:
			}
			if err := writeSMTPLine(rw, "220 2.0.0 Ready to start TLS"); err != nil {
				return
			}
			tlsConn := tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{s.cert}})
			if err := tlsConn.Handshake(); err != nil {
				return
			}
			conn = tlsConn
			rw = bufio.NewReadWriter(bufio.NewReader(conn), bufio.NewWriter(conn))
			encrypted = true
		case strings.HasPrefix(upperCommand, "AUTH"):
			select {
			case s.authCommands <- command:
			default:
			}
			if err := writeSMTPLine(rw, "235 2.7.0 Authentication successful"); err != nil {
				return
			}
		case strings.HasPrefix(upperCommand, "MAIL FROM:"):
			if err := writeSMTPLine(rw, "250 2.1.0 Sender OK"); err != nil {
				return
			}
		case strings.HasPrefix(upperCommand, "RCPT TO:"):
			if err := writeSMTPLine(rw, "250 2.1.5 Recipient OK"); err != nil {
				return
			}
		case upperCommand == "DATA":
			if err := writeSMTPLine(rw, "354 End data with <CR><LF>.<CR><LF>"); err != nil {
				return
			}
			var data strings.Builder
			for {
				dataLine, err := rw.ReadString('\n')
				if err != nil {
					return
				}
				if strings.TrimRight(dataLine, "\r\n") == "." {
					break
				}
				data.WriteString(dataLine)
			}
			s.messages <- data.String()
			if err := writeSMTPLine(rw, "250 2.0.0 Queued"); err != nil {
				return
			}
		case upperCommand == "QUIT":
			_ = writeSMTPLine(rw, "221 2.0.0 Bye")
			return
		default:
			if err := writeSMTPLine(rw, "502 5.5.1 Command not implemented"); err != nil {
				return
			}
		}
	}
}

func writeSMTPLine(rw *bufio.ReadWriter, line string) error {
	_, err := rw.WriteString(line + "\r\n")
	if err != nil {
		return err
	}
	return rw.Flush()
}

func newTestTLSCertificate() (tls.Certificate, error) {
	privateKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return tls.Certificate{}, err
	}

	template := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject: pkix.Name{
			CommonName: "aixinexchange01.aixin-chip.com",
		},
		NotBefore:   time.Now().Add(-time.Hour),
		NotAfter:    time.Now().Add(time.Hour),
		KeyUsage:    x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:    []string{"aixinexchange01", "aixinexchange01.aixin-chip.com"},
	}

	derBytes, err := x509.CreateCertificate(rand.Reader, &template, &template, &privateKey.PublicKey, privateKey)
	if err != nil {
		return tls.Certificate{}, err
	}

	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: derBytes})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(privateKey)})
	return tls.X509KeyPair(certPEM, keyPEM)
}

func withSMTPSettings(t *testing.T) {
	t.Helper()
	originalSMTPServer := SMTPServer
	originalSMTPPort := SMTPPort
	originalSMTPSSLEnabled := SMTPSSLEnabled
	originalSMTPStartTLSEnabled := SMTPStartTLSEnabled
	originalSMTPInsecureSkipVerify := SMTPInsecureSkipVerify
	originalSMTPForceAuthLogin := SMTPForceAuthLogin
	originalSMTPAccount := SMTPAccount
	originalSMTPFrom := SMTPFrom
	originalSMTPToken := SMTPToken
	originalSystemName := SystemName

	t.Cleanup(func() {
		SMTPServer = originalSMTPServer
		SMTPPort = originalSMTPPort
		SMTPSSLEnabled = originalSMTPSSLEnabled
		SMTPStartTLSEnabled = originalSMTPStartTLSEnabled
		SMTPInsecureSkipVerify = originalSMTPInsecureSkipVerify
		SMTPForceAuthLogin = originalSMTPForceAuthLogin
		SMTPAccount = originalSMTPAccount
		SMTPFrom = originalSMTPFrom
		SMTPToken = originalSMTPToken
		SystemName = originalSystemName
	})
}

func TestSendEmailUsesExplicitStartTLSWithInsecureCertificate(t *testing.T) {
	server := newFakeSMTPServer(t)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = true
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = "sender@example.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)

	select {
	case message := <-server.messages:
		require.Contains(t, message, "Subject: =?UTF-8?B?")
		require.Contains(t, message, "<p>123456</p>")
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP DATA")
	}
}

func TestSendEmailExplicitStartTLSRequiresServerSupport(t *testing.T) {
	server := newFakeSMTPServerWithSTARTTLSAdvertisement(t, false)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = true
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = "sender@example.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.Error(t, err)
	require.Contains(t, err.Error(), "STARTTLS")
}

func TestSendEmailDoesNotAutoUpgradeWhenStartTLSDisabled(t *testing.T) {
	server := newFakeSMTPServerWithSTARTTLSAdvertisement(t, true)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = false
	SMTPInsecureSkipVerify = false
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = "sender@example.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)

	select {
	case command := <-server.startTLSCommands:
		t.Fatalf("unexpected SMTP STARTTLS command: %s", command)
	default:
	}

	select {
	case message := <-server.messages:
		require.Contains(t, message, "<p>123456</p>")
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP DATA")
	}
}

func TestSMTPPlainAuthRejectsRemotePlaintextConnection(t *testing.T) {
	server := newFakeSMTPServerWithSTARTTLSAdvertisement(t, false)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = "smtp.example.com"
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = false
	SMTPInsecureSkipVerify = false
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = "sender@example.com"
	SMTPToken = "secret"

	conn, err := net.Dial("tcp", net.JoinHostPort(server.host, strconv.Itoa(server.port)))
	require.NoError(t, err)
	client, err := smtp.NewClient(conn, SMTPServer)
	require.NoError(t, err)

	err = client.Auth(AutoSMTPAuth(SMTPAccount, SMTPToken))
	require.Error(t, err)
	require.Contains(t, err.Error(), "unencrypted connection")

	select {
	case command := <-server.authCommands:
		t.Fatalf("unexpected SMTP auth command: %s", command)
	default:
	}
}

func TestNewSMTPClientHonorsExplicitStartTLSWhenPortIs465(t *testing.T) {
	server := newFakeSMTPServer(t)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = 465
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = true

	client, err := smtpSettingsSnapshot().newClient(fmt.Sprintf("%s:%d", server.host, server.port))
	require.NoError(t, err)
	defer client.Close()

	select {
	case command := <-server.startTLSCommands:
		require.Equal(t, "STARTTLS", command)
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP STARTTLS")
	}
}

func TestNewSMTPClientKeepsImplicitTLSForLegacyPort465(t *testing.T) {
	server := newFakeImplicitTLSSMTPServer(t)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = 465
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = false
	SMTPInsecureSkipVerify = true

	client, err := smtpSettingsSnapshot().newClient(fmt.Sprintf("%s:%d", server.host, server.port))
	require.NoError(t, err)
	defer client.Close()
}

func TestSendEmailSkipsAuthWhenCredentialsAreEmpty(t *testing.T) {
	server := newFakeSMTPServerWithSTARTTLSAdvertisement(t, false)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = false
	SMTPInsecureSkipVerify = false
	SMTPForceAuthLogin = false
	SMTPAccount = ""
	SMTPFrom = "sender@example.com"
	SMTPToken = ""
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)

	select {
	case command := <-server.authCommands:
		t.Fatalf("unexpected SMTP auth command: %s", command)
	default:
	}

	select {
	case message := <-server.messages:
		require.Contains(t, message, "<p>123456</p>")
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP DATA")
	}
}

func TestSendEmailSkipsAuthWhenCredentialsAreIncomplete(t *testing.T) {
	server := newFakeSMTPServerWithSTARTTLSAdvertisement(t, false)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = false
	SMTPInsecureSkipVerify = false
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = ""
	SMTPToken = ""
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)
	require.Empty(t, SMTPFrom, "concurrent deliveries must not write the fallback sender to global settings")

	select {
	case command := <-server.authCommands:
		t.Fatalf("unexpected SMTP auth command: %s", command)
	default:
	}

	select {
	case message := <-server.messages:
		require.Contains(t, message, "<p>123456</p>")
		require.Contains(t, message, "From: New API <sender@example.com>")
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP DATA")
	}
}

func TestSendEmailUsesNTLMWhenServerOnlySupportsNTLM(t *testing.T) {
	server := newFakeSMTPServer(t)
	server.authMechanisms = []string{"NTLM"}
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = true
	SMTPForceAuthLogin = false
	SMTPAccount = "no-reply"
	SMTPFrom = "no-reply@example.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)

	select {
	case command := <-server.authCommands:
		require.True(t, strings.HasPrefix(command, "AUTH NTLM "), "unexpected auth command: %s", command)
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP AUTH")
	}
}

func TestSendEmailUsesNTLMForMicrosoftAccountWhenServerOnlySupportsNTLM(t *testing.T) {
	server := newFakeSMTPServer(t)
	server.authMechanisms = []string{"NTLM"}
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = true
	SMTPForceAuthLogin = false
	SMTPAccount = "no-reply@contoso.onmicrosoft.com"
	SMTPFrom = "no-reply@contoso.onmicrosoft.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.NoError(t, err)

	select {
	case command := <-server.authCommands:
		require.True(t, strings.HasPrefix(command, "AUTH NTLM "), "unexpected auth command: %s", command)
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SMTP AUTH")
	}
}

func TestSendEmailExplicitStartTLSRejectsUntrustedCertificateByDefault(t *testing.T) {
	server := newFakeSMTPServer(t)
	defer server.close()
	withSMTPSettings(t)

	SMTPServer = server.host
	SMTPPort = server.port
	SMTPSSLEnabled = false
	SMTPStartTLSEnabled = true
	SMTPInsecureSkipVerify = false
	SMTPForceAuthLogin = false
	SMTPAccount = "sender@example.com"
	SMTPFrom = "sender@example.com"
	SMTPToken = "secret"
	SystemName = "New API"

	err := SendEmail("Verification", "receiver@example.com", "<p>123456</p>")
	require.Error(t, err)
	require.Contains(t, fmt.Sprint(err), "certificate")
}
