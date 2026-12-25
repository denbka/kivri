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

For a new project, [connect Staging](/docs/cli/#connect-a-console-project) from the overview or try the [timer walkthrough](/docs/sdk/#first-bundle-from-console). The overview updates automatically. After the first SDK check, copy the command for each platform and confirm Staging in the terminal. For the first 24 hours of an active v1 at 100%, the overview shows which app still needs a restart. A download counts as an install only after a confirmed launch.

## Read the dashboard

Switch between **Table view** and **Grid view**. Sort by name, devices, active releases or bundle storage. The status shows how many deployments need attention and how many reviews are pending. Select a metric to see the chart for that report. Click its name below the cards to collapse the chart and bring the deployments into view.

The directory filters projects by name, app, incidents and pending reviews. In **Project overview**, use the platform tags and deployment selector to narrow the results. The sidebar opens the selected deployment directly when only one matches. Click a bar or use the arrow keys to compare downloads, installs and failures in UTC. The first and last intervals may be partial. Device counts add up across deployments. Reports cannot identify a person.

**Awaiting review** links to the exact release revision or to the history of flag and config changes. The rows below show active releases per runtime. Open the counts for analytics or the pulse icon for recovery. Switching platforms keeps the section and matching deployment. If the deployment is missing, choose one.

Under **General settings**, check signing and review rules and open **Connect the SDK**. Fill in the environment variables for your server, binary version, runtime, deployment key and public key files. Run `init` with `--dry-run` first. The optional [startup check](/docs/sdk/#delivery-timing) adds `--delivery startup,foreground` to the command. Use a new runtime, integrate `useLaunch` and `useOTA`, and rebuild. Startup waits up to two seconds for the network. Late downloads take effect on the next cold start.

Choose 1, 7 or 30 days. Open deployments with failures, automatic stops or a regression hold. Storage counts unique archives and module sources per app. [Budget](/docs/server/#server-sizing) for blocks and backups separately.

## Manage the team

Scope [keys](/docs/access/) to app and deployment. Attaching or detaching preserves releases, keys and permissions. Only empty projects can be deleted. For `project attach`, `rename`, `detach` and `rm` use the current `--revision` from `project ls --json`.

## Confirmations by version

Open **Confirmations by version** in the project overview or run the command below. Each row describes the latest revision for one app, deployment, runtime, binary version range and optional module contract. If a target is missing in another visible deployment of that app, it appears without a release. Pending and stopped revisions remain visible. Inspect the revision before making decisions about delivery.

```sh
kivri project coverage Wallet --json
```

In the last seven days, how many compatible installations checked in and how many of them reported a successful launch for that label? The denominator includes installations outside the rollout. Overlapping ranges can refer to the same installation. Never add those rows. A missing confirmation does not establish a failure. With no observations or with reach disabled, counts are `null`. The report reads up to 128 targets. It cannot change a rollout.
