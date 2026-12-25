# Security policy

Please report a suspected vulnerability using [GitHub private vulnerability reporting](https://github.com/evascript-org/evascript/security/advisories/new). Avoid public issues or pull requests for undisclosed vulnerabilities. If the private form is unavailable, ask for a reporting channel without posting technical details.

Include the affected revision, target, impact and a minimal synthetic reproduction. Remove credentials, private keys, account identifiers, host names and personal paths. Never attach production data or full system logs.

## Scope and trust boundaries

- Security fixes target the current `main` branch. The Linux backend is experimental.
- The repository contains a Windows bootstrap executable. [Source and verification instructions](bootstrap/README.md) are included. Review the seed before executing it.
- Running EvaScript can execute native code. Review untrusted source as text first. Treat `--tools`, `--host` and `--kernel` as privileged build inputs.
- The shipping example binds locally by default. The Docker example publishes a loopback port. The service has no authentication or TLS and is intended for local testing.
- Only use synthetic data in bug reports. If a credential has been published, revoke or rotate it immediately and notify the maintainers privately.
