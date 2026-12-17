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

# Images and Helm Chart Moved to Quay

> Update registry allowlists, mirrors, and Helm references after OpenShell images and the Helm chart moved to Quay.

OpenShell releases publish container images and Helm charts to Quay. Earlier releases published them to GitHub Container Registry (GHCR). This page lists what changes for operators.

## New Locations

| Artifact              | Previous location                                    | New location                                            |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| Gateway image         | `ghcr.io/nvidia/openshell/gateway`                   | `quay.io/ai-openshell/gateway`                          |
| Supervisor image      | `ghcr.io/nvidia/openshell/supervisor`                | `quay.io/ai-openshell/supervisor`                       |
| Sandbox runtime image | `ghcr.io/nvidia/openshell/sandbox`                   | `quay.io/ai-openshell/sandbox`                          |
| Helm chart            | `oci://ghcr.io/nvidia/openshell/helm-chart`          | `oci://quay.io/ai-openshell/charts/openshell`           |
| Workspace Helm chart  | `oci://ghcr.io/nvidia/openshell/openshell-workspace` | `oci://quay.io/ai-openshell/charts/openshell-workspace` |

The gateway's built-in supervisor and sandbox runtime image defaults, and the Helm chart's image values, point at the new locations.

## Older Versions

Quay holds only releases published after the move. Images and charts released before the move are not copied to Quay and stay available at `ghcr.io/nvidia/openshell`. To install or pin one of those versions, use its GHCR reference. Pinned version tags and digests there keep working, and charts from those versions keep pulling their images from GHCR.

The floating `latest` and `dev` tags at `ghcr.io/nvidia/openshell` no longer update. If you track either tag, pull from Quay instead.

## Registry Allowlists and Mirrors

Allow `quay.io` wherever your hosts or clusters restrict image registries, including egress firewalls, admission policies, and containerd or Podman registry configuration.

If you mirror OpenShell images, mirror the new repositories. The Helm chart now sets `global.image.registry` to `quay.io` and each image repository to `ai-openshell/<name>`. If you set `global.image.registry` to point at a mirror, the chart now pulls `<mirror>/ai-openshell/<name>` instead of `<mirror>/openshell/<name>`. Either mirror under the new path or set each `<component>.image.repository` explicitly.

## Upgrade a Helm Release

Upgrade an existing release from the new chart reference. Set `<version>` to a release published on Quay:

```shell
helm upgrade openshell oci://quay.io/ai-openshell/charts/openshell \
  --version <version> \
  --namespace openshell \
  -f <your-values>.yaml
```

The chart is now named `openshell` instead of `helm-chart`. Resource names and selectors do not change, so the upgrade updates the existing release in place. Only the `helm.sh/chart` label changes.

If your values or `gateway.toml` name a GHCR image explicitly, such as `supervisor_image` or `sandbox_runtime_image`, update those references when you move to a release published on Quay.