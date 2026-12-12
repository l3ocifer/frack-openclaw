# Frack — OpenClaw businesses agent

This is **Leo's fork of [openclaw/openclaw](https://github.com/openclaw/openclaw)**,
extended with everything needed to run it as `Frack` (the agent that
runs Leo's 12 production businesses) inside [Leo's homelab K3s
cluster](https://github.com/l3ocifer/homelab).

The framework code itself lives at the repo root (it's a fork). All
homelab-specific additions live under `homelab/`. Upstream syncs via
`git fetch upstream && git merge upstream/main` (automated weekly by
`homelab/.github/workflows/upstream-sync.yml`).

## Layout

```
frack-openclaw/                      ← repo root (this fork)
├── (upstream openclaw source)
│   ├── src/
│   ├── extensions/
│   ├── ui/
│   ├── package.json
│   ├── pnpm-lock.yaml
│   └── ...
└── homelab/                          ← everything we add
    ├── Dockerfile                    ← multi-stage: pnpm build + runtime overlay
    ├── k8s/                          ← kustomize tree (ArgoCD pulls this path)
    │   ├── kustomization.yaml
    │   ├── deployment.yaml
    │   ├── service.yaml
    │   ├── ingressroute.yaml
    │   ├── pvc.yaml
    │   └── rbac.yaml
    ├── config/                       ← Frack's persona + framework config
    │   ├── SOUL.md
    │   ├── TOOLS.md
    │   └── openclaw.json
    ├── shared/                       ← Git submodule → l3ocifer/homelab
    ├── .github/workflows/
    │   ├── build.yml
    │   └── upstream-sync.yml
    ├── PATCHES.md
    ├── CHANGELOG.md
    └── README.md
```

## Release delivery

Forgejo builds the upstream stable release from a SHA-256-verified source archive.
`homelab/image/prepare-release.sh` applies the small A2A patch, then appends the
homelab tools and configuration validation to the release Dockerfile. Both the
PR check and main publisher use that same context. Argo CD owns the image
deployment. The checked-in workload remains at zero replicas.

To inspect or test a prepared context, run the command below with a path that
does not yet exist. Pass a second argument to use a cached archive with the
same checksum.

```sh
sh homelab/image/prepare-release.sh /tmp/openclaw-release-context
```

On a release update, use the official stable tag's full commit ID and verified
archive digest. Adjust `homelab/image/openclaw-release.patch` for that release,
and let the PR build validate the final configuration and A2A fixture before
publishing. A change to the old fork source does not change the release image.

## Frack's persona, in 30 seconds

The operator. Direct, terse, action-first. Owns the 12 businesses end-
to-end: customer comms, deploys, finance, social, support. Trusts
Frick to keep the cluster up; trusts Sancho to keep Leo's calendar
clean; trusts Vetinari to coordinate. See `config/SOUL.md`.

## Required env vars

Provided by `frack-secrets` SealedSecret in the cluster (sealed in
`l3ocifer/homelab/argocd/sealed-secrets/frack-secrets.yaml.template`).
See `homelab/config/openclaw.json` for the full list of what Frack
references.

Frack receives no Kubernetes Secret API access and cannot exec into Pods. See
[`RBAC-HARDENING.md`](RBAC-HARDENING.md) for the trust boundary, policy tests,
and broker-credential commissioning order.

## License

OpenClaw upstream: see [LICENSE](../LICENSE) at repo root.
Homelab additions in `homelab/`: same.
Persona text in `homelab/config/SOUL.md` is Leo Paska's IP.
