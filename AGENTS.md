Doc ID: slip/adr-0001

# Working on Slip

1. **Requirements.** Read [SPEC.md](SPEC.md) before changing product behavior or reviewing a change. If a slice conflicts with the spec or leaves a product choice open, resolve it with the maintainer before coding that behavior.
2. **Slice.** For first-release work, open the relevant [implementation slice](docs/slices/README.md). Check its dependencies and deliver its runnable proof with the change.
3. **Verification.** Run the slice's command against the built app and its test services. Report the command, what it proved, and any check you could not run. Use [README.md](README.md) for the starter commands.

**Test order.** Never write a unit test after writing the code it covers.

**End-to-end tests.** Strongly prefer end-to-end (E2E) tests as the only tests for a feature. Use them to verify complex features through the running app. End each E2E run with an artifact that records the command, the expected and observed results, and the outcome. A reviewer must be able to rerun the command and verify those results.

**Share reads.** When changing a reader, redirect, raw route, or screenshot route, run the access checks that cover it. Each response must use the share's current policy before it exposes content or redirects.

**Tracking.** Track slice work on the [Slip project board](https://github.com/users/aduthekaddu/projects/6).
