# Security Policy

This policy covers [LongShang New API](https://github.com/XiaoLong-Taiwan/longshang-newapi), the personal fork maintained by XiaoLong-Taiwan. For vulnerabilities in the original New API project, follow the [QuantumNous upstream security policy](https://github.com/QuantumNous/new-api/security/policy).

## Supported Versions

Once the fork has published a release, security updates target its most recent published version. Check the [fork’s releases](https://github.com/XiaoLong-Taiwan/longshang-newapi/releases) for availability.

## Frequently Reported Behaviors That Are Expected

Check this list before submitting a report. If you find a security impact beyond what an entry describes, please [report it privately](#how-to-report).

### Midjourney images can be viewed without signing in

New API lets anyone who has the image link or knows the task ID on that instance view the corresponding image without an account or API key. Keep this in mind when sharing links or task IDs. Turning off `MjForwardUrlEnabled` changes the URL returned to clients; it does not make images private.

This behavior covers viewing the image only. For example, if an unauthenticated caller can also read the task’s private details or modify the task, please report that separately.

### Site content published by the root role

The New API `root` role can publish site content through settings designed for that purpose. For example, the About page supports HTML. A report that only shows this content rendering as intended for visitors does not establish an XSS vulnerability.

Please report cases where someone without permission can control the published content, or where the content bypasses an intended restriction such as HTML sanitization or iframe isolation. Support for HTML does not imply support for arbitrary scripts.

## Reporting a Vulnerability

We take security vulnerability reports very seriously. If you discover a security issue, please follow the steps below for responsible disclosure.

### How to Report

**Do NOT** report security vulnerabilities in public GitHub Issues.

Use [GitHub private vulnerability reporting for this fork](https://github.com/XiaoLong-Taiwan/longshang-newapi/security/advisories/new) when it is enabled. If GitHub does not offer the private reporting form, use a private contact method listed by [XiaoLong-Taiwan](https://github.com/XiaoLong-Taiwan), if available.

### What to Include

To help us understand and resolve the issue more quickly, please include the following information in your report:

1. **Vulnerability Type** - Brief description of the vulnerability (e.g., SQL injection, XSS, authentication bypass, etc.)
2. **Affected Component** - Affected file paths, endpoints, or functional modules
3. **Reproduction Steps** - Detailed steps to reproduce
4. **Impact Assessment** - Potential security impact and severity assessment
5. **Proof of Concept** - If possible, provide proof of concept code or screenshots (do not test in production environments)
6. **Suggested Fix** - If you have a fix suggestion, please provide it
7. **Your Contact Information** - So we can communicate with you

## Response Process

1. **Acknowledgment:** The fork maintainer will acknowledge the report.
2. **Initial Assessment:** The maintainer will assess the report and follow up privately.
3. **Fix Development:** Based on the severity of the vulnerability, we will prioritize developing a fix.
4. **Security Advisory:** After the fix is released, we will publish a security advisory (if applicable).
5. **Credit:** If you wish, we will credit your contribution in the security advisory.

## Security Best Practices

When deploying and using New API, we recommend following these security best practices:

### Deployment Security

- **Use HTTPS:** Always serve over HTTPS to ensure transport layer security
- **Firewall Configuration:** Only open necessary ports and restrict access to management interfaces
- **Regular Updates:** Update to the latest version promptly to receive security patches
- **Environment Isolation:** Use separate database and Redis instances in production

### API Key Security

- **Key Protection:** Do not expose API keys in client-side code or public repositories
- **Least Privilege:** Create different API keys for different purposes, following the principle of least privilege
- **Regular Rotation:** Rotate API keys regularly
- **Monitor Usage:** Monitor API key usage and detect anomalies promptly

### Database Security

- **Strong Passwords:** Use strong passwords to protect database access
- **Network Isolation:** Database should not be directly exposed to the public internet
- **Regular Backups:** Regularly backup the database and verify backup integrity
- **Access Control:** Limit database user permissions, following the principle of least privilege

## Security-Related Configuration

Please ensure the following security-related environment variables and settings are properly configured:

- `SESSION_SECRET` - Use a strong random string
- `SQL_DSN` - Ensure database connection uses secure configuration
- `REDIS_CONN_STRING` - If using Redis, ensure secure connection

For detailed configuration instructions, please refer to the project documentation.

## Disclaimer

This project is provided "as is" without any express or implied warranty. Users should assess the security risks of using this software in their environment.