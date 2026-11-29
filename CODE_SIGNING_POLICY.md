# Code signing policy

PartyUp's Windows releases are distributed without a publisher certificate. The application does not require a certificate, a license key, or activation to run. Windows may display an unknown-publisher or reputation warning, and some device policies can block unsigned applications.

## Builds and release checks

The source repository is [vowanchik/DegradCalendar](https://github.com/vowanchik/DegradCalendar). [Vladimir Rozhnov (@vowanchik)](https://github.com/vowanchik) maintains the project and reviews external contributions.

`pnpm package:win` builds the Windows application without signing, checks the PartyUp product name and version in both executables, and writes the portable executable and its SHA-256 checksum to `release/`. GitHub Actions uses the same build command. Publishing verifies asset checksums and Windows product metadata; a publisher signature is optional. SHA-256 checksums verify file integrity against the published manifest and do not authenticate the publisher.

There is no active SignPath signing integration. Android and iOS use their own platform signing mechanisms, separately from Windows publisher certificates.

## Privacy

See the [PartyUp privacy policy](PRIVACY.md) for information about the chosen server, external services, and optional mobile push notifications.
