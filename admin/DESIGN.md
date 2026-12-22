# Kivri Console

## First pass

Operators need to choose the right deployment, see what is being offered and stop a bad release quickly. Keep the product monochrome. Paper `#ffffff`, tray `#f6f6f6`, seam `#dedede`, caption `#616161`, ink `#000000`. Invert surface contrast in dark mode. Space Grotesk for headings and controls, system monospace for hashes and code. Use tabular numbers for counts. Align names and controls left with actions at the far right.

```
Apps    | LinguaPath  / Production         Upload
        | Releases    Flags    Analytics    Safety
Account | Downloads    Installs    Failures
        | Release history
```

## Revised layout

The totals could describe any deployment and bury a stalled stage. Lead with the latest release, its actual state and a ruler of the eligible audience. Keep the scope of deployment totals explicit. Show planned reach separately from delivery. Put changes to trust and deletion in Safety or signing settings, away from routine actions. On phones collapse navigation and keep the state and controls adjacent.

```
Desktop                                         Phone
Apps    | LinguaPath / Production    Signing    Menu       Kivri
        | Releases  Flags  Analytics …          LinguaPath / Production
        | v8  Awaiting review       Review      Releases  Flags  …
        | Planned rollout              25%      v8  Awaiting review
        | ||||||||||......................      Planned rollout   25%
        | Deployment totals                     ||||||||............
Account | Release history              Upload   Review      Details
```

Filled marks indicate enabled reach. Outlined marks identify a plan on hold. Each state also has a text label so it can be read without interpreting the pattern.

## Release preview and comparison

First pass used a second rollout ruler for preview and two full release summaries side by side. Keep the same five colors and type scale above. Align labels left and numeric columns right.

```
Preview         |||||||.......   50%
Comparison      Release         Baseline
                metrics         metrics
```

A second ruler could make estimated reach look like a live deployment. A single aligned table makes the two failure counts and their sample sizes easier to check on a phone. Keep preview separate from upload and place approval requirements beside the blocking reasons.

```
Preview v9            Approval required
Estimated reach       18 of 72 compatible
[Edit metadata]        [Upload release]

Release [v8]   Baseline [v7]
                  v8       v7     Change
Devices          100      180
Failures          2%       1%      +1 pp
```

Use the server's reported change. Leave unavailable values blank with a dash and explain missing samples next to the table.

## Flags and regression checks

Keep the five surface and type colors above. Set flag keys in system monospace, actions and device counts in Space Grotesk. First pass kept every flag attribute in one table and put release health in Analytics.

```
Key   Owner   Status   Expiry   Value   Fallback   Seen   Goal   Actions
```

This hides actions offscreen on phones and separates a stalled rollout from its cause. Instead, align each key and state on the left with actions on the right. Group exposures by the value the device received. Preserve those two columns on narrow screens. Reveal conversion counts and rates together when both samples qualify.

```
lesson_hint   Active                  Edit   Disable   Archive   Delete
Learning team       Value  true          Fallback  false   Experiment
Expires tomorrow    72 exposures         81 exposures

Rollout                                                        1%
|...............................................................|
Watching failures   +3 pp against v7   58 and 120 devices
```

Use the existing ruler only for reach. Put the regression check under it with both sample counts and the time the state began. Keep the change in percentage points distinct from a stage's absolute failure limit.

## First release

The original empty state centered a command beside a general warning. Chrome inspection showed the command wrapping in the middle of an option and app deletion competing with deployment creation.

```
       No releases
       command
```

Keep the palette, type and sidebar. Left-align the next task and the inputs it needs, with a copyable local packaging example. Reserve a confirmation for actions that can actually expose the release.

```
App / Deployment                     Code signing
No releases in Staging
Register public key  |  Prepare ZIP  |  Check reach
Example for [iOS]                     Copy
kivri release-react ... --out update.zip
```

On phones stack the instructions in reading order. Give waiting and failed requests their own status so an unavailable deployment cannot look empty.

## Independent module versions

A release operator needs to answer three questions before approving a change. Which binary can execute the code? Which version is changing? Who still needs to approve? Keep the app and deployment visible above the workspace. Anchor module selection to one runtime and show the approved base alongside the pending release.

```
Runtime     android-split  · Android                   Policy
Approved    v4                              Check versions
Training    1.0.0       |  Practice      Signed versions
Progress    1.1.0       |  Requirements  Compatible host
                        |  History       Earlier version
```

The left side selects a module. The right side displays the owner, dependencies and immutable versions. On a phone the inspector follows the selector. Version changes are a draft until the server has checked the complete set. The export contains no signing secret. Upload and preview return to the existing release flow.

Collectors report one module version in the context of a release. Keep version, release and reporting device counts together in Analytics. A fallback can hide a module failure from whole-app health. Show the failure count next to the load count.

For flags, keep current state and proposed state distinct. The history view aligns before and after values. The emergency action can only disable a rule using its approved fallback. It must not be confused with approval of the pending rule.

[Console captures](../artifacts/console-3.0.0/README.md) · [Accessibility checks](../infra/qa/field-checks.md#console-accessibility)
