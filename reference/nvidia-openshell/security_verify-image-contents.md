> This page is for version Latest (v0.1.13) (default).
> For other versions, use one of these documentation indexes:
> - Latest (v0.1.13) (default): https://docs.nvidia.com/openshell/latest/llms.txt
> - Dev: https://docs.nvidia.com/openshell/dev/llms.txt
> - v0.1.13: https://docs.nvidia.com/openshell/v0.1.13/llms.txt
> - v0.1.12: https://docs.nvidia.com/openshell/v0.1.12/llms.txt
> - v0.1.11: https://docs.nvidia.com/openshell/v0.1.11/llms.txt
> - v0.1.10: https://docs.nvidia.com/openshell/v0.1.10/llms.txt
> - v0.1.9: https://docs.nvidia.com/openshell/v0.1.9/llms.txt
> - v0.1.8: https://docs.nvidia.com/openshell/v0.1.8/llms.txt
> - v0.1.7: https://docs.nvidia.com/openshell/v0.1.7/llms.txt
> - v0.1.6: https://docs.nvidia.com/openshell/v0.1.6/llms.txt
> - v0.1.5: https://docs.nvidia.com/openshell/v0.1.5/llms.txt
> - v0.1.4: https://docs.nvidia.com/openshell/v0.1.4/llms.txt
> - v0.1.3: https://docs.nvidia.com/openshell/v0.1.3/llms.txt
> - v0.1.2: https://docs.nvidia.com/openshell/v0.1.2/llms.txt
> - v0.1.1: https://docs.nvidia.com/openshell/v0.1.1/llms.txt
> - v0.1.0: https://docs.nvidia.com/openshell/v0.1.0/llms.txt
> - v0.0.116: https://docs.nvidia.com/openshell/v0.0.116/llms.txt

> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.nvidia.com/openshell/llms.txt.

# Verify the Contents of Published OpenShell Images

> Read the SBOM attestation attached to published gateway and supervisor images to audit what each image contains.

Published gateway and supervisor images carry one SPDX SBOM per platform as OCI attestations.

Stable releases publish rebuilt images under version tags such as `0.4.3`.
Promoting a prerelease preserves its commit-SHA image tags, which continue to
identify the images used for qualification.

## Inspect an Image

Read a platform's document without pulling the image:

```shell
docker buildx imagetools inspect quay.io/ai-openshell/gateway:latest --format '{{ json (index .SBOM "linux/amd64").SPDX }}'
```

List the packages instead of the full document:

```shell
docker buildx imagetools inspect quay.io/ai-openshell/gateway:latest --format '{{ range (index .SBOM "linux/amd64").SPDX.packages }}{{ .name }}@{{ .versionInfo }}{{ println }}{{ end }}'
```

The same commands work for `quay.io/ai-openshell/supervisor`.

## Coverage

Every SBOM lists the base-image packages. Release Dev, Release, and Pre-release images also list the Rust crates compiled into their OpenShell binary.

> **Note**
>
> OpenShell also publishes minimal SLSA provenance. It records how BuildKit produced the image, including its source revision, build platform, and base-image materials, without the extra build parameters included by full provenance.

## Verify Signatures

The release workflows sign the `gateway`, `sandbox`, and `supervisor` images and the `openshell` and `openshell-workspace` Helm charts with keyless [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) signatures. A signature covers a digest, so verify the digest you deploy. Use cosign 3.0.1 or later. Artifacts published before signing started carry no signature.

```shell
cosign verify quay.io/ai-openshell/gateway@sha256:<digest> \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository ai-openshell/openshell \
  --certificate-identity https://github.com/ai-openshell/openshell/.github/workflows/release-publish.yml@refs/heads/main \
  --certificate-github-workflow-ref refs/heads/main
```

For a chart, pass `quay.io/ai-openshell/charts/openshell@sha256:<digest>`. These flags accept stable releases and prereleases dispatched from `main`. Keep the repository flag: the identity alone names a workflow file that any repository can call. For any prerelease, replace the last two flags with `--certificate-identity-regexp '^https://github\.com/ai-openshell/openshell/\.github/workflows/release-publish\.yml@refs/(heads/main|tags/v[0-9]+\.[0-9]+\.[0-9]+-pre\.[1-9][0-9]*)$'`. For a dev build, replace them with `--certificate-identity https://github.com/ai-openshell/openshell/.github/workflows/release-dev.yml@refs/heads/main`.