# Kubernetes templates

Keep cluster settings in `my-app/cluster.env.local`, which Git ignores.
Use your cluster's values in place of these examples.

```sh
export APP_NAMESPACE=example
export STORAGE_CLASS=example-storage
export APP_HOST=chat.example.com
export INGRESS_IP=192.0.2.10
```

Use the ingress controller's verified IPv4 address as seen by the application.
The network policy and trusted proxy setting use the same address.

From `my-app/`, render the manifest you need before applying it. For example,
to preview the application deployment and network policy, run

```sh
. ./cluster.env.local
envsubst '$APP_NAMESPACE $STORAGE_CLASS $APP_HOST $INGRESS_IP' < deploy/kubernetes/06-eloquence.yaml
```

Keep the variable list explicit so the provisioning job's shell variables
stay intact. Keep rendered output out of Git. The existing GitHub Actions
workflow builds the image without applying these templates.
