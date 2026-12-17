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

# Traces

> The OpenTelemetry spans that the OpenShell gateway, compute drivers, and sandbox supervisors export, how they are named, and the resource attributes that identify where they came from.

Traces show how the gateway handles each request, including the compute-driver work it performs, and how each sandbox supervisor starts up. Use them to find where time goes in an operation such as sandbox creation, or to follow one request across the gateway and its compute driver.

## Enable Traces

Set an OTLP collector endpoint in `gateway.toml`:

```toml
[openshell.gateway.otlp]
endpoint = "https://backend:4317"
```

In the Helm chart, set the table under `gatewayConfig`. The gateway passes the endpoint to the compute drivers and sandbox supervisors it starts, and supervisors connect to the collector directly, so it must be reachable from sandboxes too. For a separate trace collector, OTLP/HTTP, headers, TLS, sampling, and the other settings, refer to [OTLP Export](/openshell/latest/how-it-works/gateways/configuration#otlp-export).

## What Is Traced

| Component               | Spans                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Gateway requests        | One server span for each inbound gRPC or HTTP request. Request spans carry `method`, `path`, and the `request_id` that also appears in gateway logs.                                                         |
| Gateway background work | Reconciliation, driver watches, and credential refresh. These start their own traces because no request supplies a parent. Credential refresh creates a span only when a credential is due or needs cleanup. |
| Compute drivers         | Child spans for each compute-driver operation the gateway performs, from both the gateway's side and the driver's side.                                                                                      |
| Sandbox supervisors     | Supervisor startup, such as loading policy, plus inspected HTTP requests and the stages they execute.                                                                                                        |

These are OpenShell's own spans. Spans that the agent produces travel separately, through the [agent trace relay](/openshell/latest/observability/overview#agent-traces).

Store operations, health checks, periodic supervisor RPCs (`GetSandboxConfig` and `ReportProviderReadiness`), and connection-level egress diagnostics use DEBUG level. Set the gateway or sandbox log level to `debug` to include them. Inspected HTTP request spans and their executed stage children use INFO level, including allowed requests. Their volume is not limited by the legacy denial-span budgets. See [size supervisor trace collection](/openshell/latest/observability/ocsf-events#size-supervisor-trace-collection) before enabling supervisor trace export.

## Span Names

Each component names its spans after the operation it performs:

| Component               | Span names                                                                               | Examples                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Gateway requests        | The gRPC service and method, or the HTTP method for other requests                       | `openshell.v1.OpenShell/CreateSandbox`, `GET`                                                         |
| Gateway background work | The task                                                                                 | `reconcile.sandboxes`, `refresh.provider_credentials`                                                 |
| Compute drivers         | The compute-driver RPC, with child spans prefixed by the driver name                     | `openshell.compute.v1.ComputeDriver/CreateSandbox`, `docker.provision`                                |
| Sandbox supervisors     | Lifecycle spans use `supervisor.`; inspected HTTP uses request and stage operation names | `supervisor.startup`, `supervisor.policy.load`, `openshell.http.request`, `openshell.policy.evaluate` |

`supervisor.boundary.connect` measures the wait for an authenticated boundary connection. During policy discovery it is a child of `supervisor.boundary.discover_policy`, and the initial wait and its retries share one span. If the startup deadline cancels the connection wait, the connect span has no status and `supervisor.startup` records the error.

`openshell.boundary.transport` identifies the transport. For `dial` and `backend`, `openshell.boundary.connect_attempts` counts attempts made by the supervisor. Inbound transports omit that attribute because the runtime makes the connection attempts.

`openshell.credential.prepare` records how credential preparation finished in `openshell.credential.preparation`. A prepared credential also records its `openshell.credential.mechanism` and `openshell.credential.placement`. Credential values are never recorded.

The gateway's client span and the driver's server span for a compute-driver call share the same name, which also appears in `rpc.method`. Their service names and span kinds tell them apart. A driver watch stream records a terminal status when it observes one. If the gateway stops consuming the stream first, the span status stays unset.

## Resource Attributes

Resource attributes identify which process produced a span:

| Attribute                          | Value                                                                                                          | Set on                           |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `service.name`                     | `openshell-gateway`, `openshell-driver-<driver>`, such as `openshell-driver-docker`, or `openshell-supervisor` | Every span                       |
| `service.version`                  | The OpenShell version                                                                                          | Every span                       |
| `openshell.gateway.name`           | The gateway name                                                                                               | Every span                       |
| `openshell.gateway.compute_driver` | The configured compute driver, such as `kubernetes`                                                            | Gateway and compute-driver spans |
| `openshell.sandbox.id`             | The sandbox ID                                                                                                 | Supervisor spans                 |

To override the gateway's `service.name`, set `service_name` under `[openshell.gateway.otlp]`. Compute-driver and supervisor service names are fixed. To add your own attributes, such as `deployment.environment`, set `OTEL_RESOURCE_ATTRIBUTES` in the gateway's environment.

### Gateway Names

The gateway name comes from `name` under `[openshell.gateway]`, the `--name` flag, or `OPENSHELL_GATEWAY_NAME`, and defaults to `openshell`. The Helm chart sets it with `server.name`, which defaults to the chart's full name.

Give each installation that reports to the same collector its own name, including each high-availability deployment, so that you can tell their spans apart. The replicas of one installation share its name.

## Trace Context

The gateway continues a valid W3C `traceparent` sent by the caller, so a client's trace can include the gateway's spans for its requests. Without one, the gateway starts a new trace.

The CLI forwards `TRACEPARENT` and `TRACESTATE` from its environment on gateway requests from its standard commands. A CI pipeline instrumented with an OpenTelemetry integration that exports these variables (for example the Jenkins OpenTelemetry plugin or an OpenTelemetry GitHub Action) therefore parents the gateway's spans for the commands it runs, with no collector or provider configuration on the CI runner.

The gateway also passes its trace context to compute drivers, so driver spans appear in the same trace as the gateway request that caused them. Built-in drivers export their spans through the gateway's process. Managed external drivers receive the trace endpoint, gateway name, and compute driver from the gateway. Drivers that you run yourself own their telemetry configuration.

## Next Steps

* Configure [OTLP export](/openshell/latest/how-it-works/gateways/configuration#otlp-export), including sampling and the `OTEL_*` variables the gateway honors.
* See the [Observability Overview](/openshell/latest/observability/overview) for the other signals OpenShell produces.