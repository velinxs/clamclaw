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

# Drivers

> Understand the compute and credential driver extension points in OpenShell.

OpenShell uses drivers to connect the gateway to workload runtimes and
credential stores. Drivers implement a stable capability boundary while the
gateway owns the public API, authorization, workspace scoping, and resource
lifecycle.

## Compute Drivers

Compute drivers create, inspect, and delete sandbox workloads. OpenShell ships
drivers for Kubernetes, Docker, Podman, virtual machines, and Windows MXC. An
external compute driver communicates with the gateway over a Unix domain
socket and negotiates its protocol version and capabilities before serving
requests.

For built-in driver configuration and behavior, refer to
[Runtimes](/openshell/latest/how-it-works/sandboxes/runtimes). For implementation details, refer
to each driver crate:

| Driver      | Crate                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Docker      | [`openshell-driver-docker`](https://github.com/ai-openshell/desktop/blob/main/crates/openshell-driver-docker/README.md)           |
| Podman      | [`openshell-driver-podman`](https://github.com/ai-openshell/desktop/blob/main/crates/openshell-driver-podman/README.md)           |
| MicroVM     | [`openshell-driver-vm`](https://github.com/ai-openshell/desktop/blob/main/crates/openshell-driver-vm/README.md)                   |
| Kubernetes  | [`openshell-driver-kubernetes`](https://github.com/ai-openshell/openshell/blob/main/crates/openshell-driver-kubernetes/README.md) |
| Windows MXC | [`openshell-driver-mxc`](https://github.com/ai-openshell/openshell/blob/main/crates/openshell-driver-mxc/README.md)               |

The gateway launches the VM, Podman, and Docker drivers itself. Refer to
[Launched drivers](/openshell/latest/how-it-works/gateways/configuration#launched-drivers) for how the gateway starts them, delivers configuration, and detects them.

### Using an External Compute Driver

External compute drivers must implement [`compute_driver.proto`](https://github.com/ai-openshell/openshell/blob/main/proto/compute_driver.proto).
Refer to [Protocol Negotiation](/openshell/latest/extensibility/overview#protocol-negotiation) for the metadata and capability requirements, and
[Isolation Backends](/openshell/latest/extensibility/isolation-backends) for the workload runtime
contract. Your driver must also acknowledge the gateway's
[resource admission policy](/openshell/latest/how-it-works/gateways/configuration#external-resource-admission).

Run your driver as a separate service listening on a Unix domain socket, or on
Windows a local named pipe. The gateway does not start or supervise it.
Restrict access to the gateway user and make the endpoint accessible from the
gateway's host or container. On Windows, set `socket_path` to the pipe, for
example `\\.\pipe\example-compute`; only local pipes are accepted, and the driver
owns the pipe's access list.

Select a name that is not reserved by a built-in driver, then add it and the
socket path to your existing `gateway.toml`:

```toml
[openshell]
version = 2

[openshell.gateway]
compute_driver = "example-compute"

[openshell.drivers.example-compute]
socket_path = "/run/openshell/example-compute.sock"
```

On Windows, write the pipe in a TOML literal string, in single quotes, so the
backslashes are not read as escapes:

```toml
[openshell.drivers.example-compute]
socket_path = '\\.\pipe\example-compute'
```

The gateway checks who owns the pipe each time it opens it, and connects only to
a pipe owned by the account the gateway runs as. A pipe owned by any other
account is refused at once, with an error that names the owner, and is not
retried. The trusted account is the gateway's own; it cannot be changed yet.

Run the driver as the same account as the gateway, and create the pipe with that
account as its owner and with an access list that allows only that account. A
pipe created from an elevated prompt is owned by the Administrators group unless
the driver sets the owner explicitly, and the gateway then refuses it.

Start the driver, then start or restart the gateway with this configuration. Use
`openshell gateway info` from a CLI connected to that gateway to verify the
active driver and negotiated capabilities. See the
[Extension Driver configuration reference](/openshell/latest/how-it-works/gateways/configuration#extension-driver)
for configuration details.

## Credential Drivers

Credential drivers store provider credentials behind opaque handles. The
gateway resolves those handles when a provider is attached without persisting
the secret value in the provider record. OpenShell includes database,
Kubernetes Secret, and Vault-compatible credential drivers.

Configure the active credential driver in the
[Gateway Configuration](/openshell/latest/how-it-works/gateways/configuration#credential-drivers).
For implementation details, refer to each driver crate:

| Driver             | Crate                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Database           | [`openshell-driver-db-credstore`](https://github.com/ai-openshell/openshell/tree/main/crates/openshell-driver-db-credstore)             |
| Kubernetes Secrets | [`openshell-driver-kubernetes-secrets`](https://github.com/ai-openshell/openshell/tree/main/crates/openshell-driver-kubernetes-secrets) |
| Vault              | [`openshell-driver-vault`](https://github.com/ai-openshell/openshell/tree/main/crates/openshell-driver-vault)                           |

External credential drivers implement [`credential_driver.proto`](https://github.com/ai-openshell/openshell/blob/main/proto/credential_driver.proto).

## Compatibility

Drivers exchange peer metadata with the gateway and advertise their extension
family capability. Upgrade both peers together when the protocol version
changes. Refer to [Extension Protocol Negotiation](/openshell/latest/extensibility/overview#protocol-negotiation)
for the negotiation contract.