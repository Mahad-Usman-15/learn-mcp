# Step 18: Deploy and test

- [x] Copy the verified Step 17 implementation and separate production Worker resources and operational tables while retaining Step 15 Hyperdrive.
- [x] Configure local, staging, and production modes. Verify staging builds with separate bindings and rejects a production Hyperdrive ID. Make the custom domain configurable.
- [x] Implement CI/CD gates for tests, authenticated isolation checks, evals, and manual production approval.
- [x] Document cross-client testing, release verification, and rollback; validate the rollback command with a dry run.
- [x] Deploy and verify production, preserving earlier Worker deployments.
- [ ] Provision independent staging Hyperdrive configurations, deploy staging, and rehearse a live staging rollback.
- [ ] Configure the GitHub environments, reviewer and secrets, then verify the release workflow and staging evals.
- [x] Capture the production read-only smoke checks in Claude and ChatGPT.
- [ ] Finish the cross-client plan, including staging checks, and record the milestone defence.
- [x] Add the reflection to `NOTES.md`.
