# CI Trigger Fix (manual step required)

The current Personal Access Token lacks the `workflow` scope, so GitHub refuses updates to files under `.github/workflows/`.

Please apply this change yourself (or regenerate a token with Workflows: Read and write permission).

## File: `.github/workflows/privateinbox-worker.yml`

Change the `on.push.branches` from:

```yaml
branches: [feat/cloudflare-free-inbox]
```

to:

```yaml
branches: [main, feat/cloudflare-free-inbox]
```

## File: `.github/workflows/privateinbox-backend.yml`

Change similarly:

```yaml
branches: [main, feat/private-inbox-core]
```

After updating, push to `main` or merge the PR so that future pushes to main will run the checks.
