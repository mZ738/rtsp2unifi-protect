# Changelog

Versions follow [Semantic Versioning](https://semver.org/). Releases are cut with `npm version <major|minor|patch>` and `git push --follow-tags`; the [Release workflow](.github/workflows/release.yml) then runs the tests, publishes the image to `ghcr.io/mz738/rtsp2unifi-protect` and creates the GitHub release.

## [Unreleased]

### Fixed

- **Snapshots cut short:** when the camera closed the connection after answering, as it does after every HTTP snapshot, the forwarder dropped whatever it had not yet handed to the kernel for the NVR: up to 64 KB, the end of the picture. UniFi Protect then failed the snapshot and did not ask again for about a minute. The forwarder now sends what is queued before it closes the client. Seen with snapshots over about 100 KB while the same process was forwarding video.

## [2.2.2] - 2026-11-07

### Security

- `follow-redirects` 1.16.2 (CVE-2026-116689, GHSA-mrwp-f3q8-3g9p): custom credential headers could follow cross-origin redirects. It is a transitive dependency of `soap` and `axios`.

## [2.2.1] - 2026-10-24

### Security

- The runtime image no longer ships npm, npx, corepack or yarn. The application does not need them (`node main.js` with dependencies installed in the build stage), and the npm bundled with `node:24-alpine` carried four fixable HIGH findings (`brace-expansion` 5.0.9: CVE-2026-102276, CVE-2026-102278; `undici` 6.28.0: CVE-2026-109869, CVE-2026-19534) that the new image scan ([#8](https://github.com/mZ738/rtsp2unifi-protect/pull/8)) reported. Removing the tools fixes the report and shrinks the attack surface; a rebuild alone would not have helped, as Node 24.22.1 still bundles the same versions.

### Changed

- The weekly image scan opens an issue (label `image-scan`) with the Trivy report when it finds fixable HIGH/CRITICAL vulnerabilities, or appends the report to the open one; the job still fails so the owner is mailed.

## [2.2.0] - 2026-10-23

### Changed

- **New home and name.** The project moved from the fork `mZ738/onvif-server` to its own repository, `rtsp2unifi-protect`; the package and the container image are renamed accordingly (`ghcr.io/mz738/rtsp2unifi-protect`). Older releases and their images stay in the archived fork. Nothing inside changed: the systemd unit and metric names (`onvif-server`, `onvif_server_*`) and the default MQTT client id are as before, so an existing installation only needs a new remote URL.

## [2.1.2] - 2026-10-23

### Added

- `manufacturer` and `model` per camera: what `GetDeviceInformation` and the discovery scopes report, so an NVR offers the camera under a name of your choosing instead of "Onvif Cardinal". Defaults unchanged.

## [2.1.1] - 2026-10-22

### Fixed

- `npm run vendor-schemas` left `wsdl/vendor/` readable only for the user who ran it (the staging directory comes from `mkdtemp`, 0700). A server running under its own user then reported `schemas not vendored` and fetched the schemas from the internet on every start. Directories are now 0755 and files 0644 ([#6](https://github.com/mZ738/onvif-server/issues/6)).

### Added

- A weekly workflow watches Ubiquiti's UniFi Protect release notes and opens an issue when a release mentions third-party cameras.
- Docs: a camera adopted before `motion:` existed must be adopted again; one MAC per camera IP also applies to veth setups.

## [2.1.0] - 2026-10-22

First release of this fork. Everything below is on top of davidcoulson/onvif-server 2.0.0.

### Added

- **Motion events** (`motion:` per camera, `mqtt:` block): an Onvif PullPoint event service fed from one MQTT topic per camera, with `resetAfter` as a safety net. UniFi Protect 7.1.55+ turns these into motion events - a camera adopted earlier has to be adopted again. The broker password comes from `MQTT_PASSWORD`, never from the config file.
- **Audio** (`audio:`): the audio track is advertised in the Onvif profiles; Protect shows the microphone.
- **Prometheus metrics** (`metrics:`): connections, bytes, SOAP requests and errors, event subscriptions, motion state, MQTT state, and `onvif_server_proxy_max_idle_seconds` per forwarded connection for a stall watchdog.
- **`--check` / `-t`**: validates the configuration and the local schemas without opening a port; usable as `ExecStartPre=`.
- **Starting without internet**: `npm run vendor-schemas` stores the Onvif/OASIS/W3C schema chain locally; the server loads it from there.
- **Protect 7.2 calls**: encoder options and configuration (reported, not changeable), time and NTP calls.
- **Docs** under `docs/`: configuration, running, adopting in UniFi Protect with feature support per Protect version, troubleshooting.

### Changed

- One TCP forwarder per address *and* port (upstream only listened on the last camera's address).
- The server fails loudly when the WSDL cannot be loaded instead of answering HTTP 500 forever.
- TCP keepalive on forwarded connections; the WS-Discovery `InstanceId` grows with every start; one discovery socket instead of one per probe.
- `follow-redirects` updated (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c).

[2.2.0]: https://github.com/mZ738/rtsp2unifi-protect/releases/tag/v2.2.0
[2.1.2]: https://github.com/mZ738/onvif-server/releases/tag/v2.1.2
[2.1.1]: https://github.com/mZ738/onvif-server/releases/tag/v2.1.1
[2.1.0]: https://github.com/mZ738/onvif-server/releases/tag/v2.1.0
