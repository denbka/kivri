---
title: Projects
description: Group iOS and Android apps while keeping separate releases and access rights.
---

A project holds at most one app per platform. Apps can also stand alone. As administrator, create a project in the [Console](/docs/admin/) or run the commands below on a fresh instance. Each new platform gets independent Staging and Production deployments.

```sh
kivri project add Wallet --set '[{"platform":"ios","name":"Wallet-iOS"},{"platform":"android","name":"Wallet-Android"}]'
kivri project add Maps --set '[{"platform":"ios","name":"Maps-iOS"}]'
kivri project ls --days 7 --json
```

After [native setup](/docs/sdk/#connect-a-native-project), an operator can publish by project name with `kivri push Wallet 1.0.0 -p ios`. [Link the project](/docs/cli/#push-a-signed-update) to remember the platform and signer on this workstation. The command submits one platform at a time.

## Read the dashboard

Choose 1, 7 or 30 days. Open deployments with failures, automatic stops or a regression hold. Storage counts unique archives and module sources per app. [Budget](/docs/server/#server-sizing) for blocks and backups separately.

## Manage the team

Scope [keys](/docs/access/) to app and deployment. Attaching or detaching preserves releases, keys and permissions. Only empty projects can be deleted. For `project attach`, `rename`, `detach` and `rm` use the current `--revision` from `project ls --json`.
