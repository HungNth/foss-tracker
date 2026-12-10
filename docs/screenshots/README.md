# FOSS Tracker — Screenshot Gallery

[← Back to main README](../../README.md) · [Interactive Showcase & Docs (`hungnth.github.io/foss-tracker`)](https://hungnth.github.io/foss-tracker/)

All twelve HiDPI (`2x`) captures below are generated deterministically against the real FOSS Tracker binary using synthetic data (`pnpm screenshots`).

<table>
  <tr>
    <td width="50%" valign="top">
      <p><strong>1. Dashboard — Cards View (Dark Theme)</strong><br />KPI strip, ordered Group sidebar, Priority <code>P1</code>–<code>P3</code> cards with Star Count, <code>Priority | Recent | Stars ↓/↑</code> sort toggle, <code>Pre-release</code> and <code>Gist</code> badges, and quick copy/seen actions.</p>
      <a href="./01-dashboard-cards-dark.png">
        <img src="./01-dashboard-cards-dark.png" alt="FOSS Tracker Dashboard Cards View in Dark Theme" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>2. Dashboard — Cards View (Light Theme)</strong><br />Matching dataset in Light theme with semantic contrast tokens for daytime workspaces.</p>
      <a href="./02-dashboard-cards-light.png">
        <img src="./02-dashboard-cards-light.png" alt="FOSS Tracker Dashboard Cards View in Light Theme" width="100%" />
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><strong>3. Compact View &amp; Server-Side Pagination</strong><br />High-density row list with continuous global index numbers, compact Star Count (<code>★</code>), persisted <code>Per page</code> selector, and windowed pagination.</p>
      <a href="./03-dashboard-compact-dark.png">
        <img src="./03-dashboard-compact-dark.png" alt="FOSS Tracker Compact List View with Pagination Bar" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>4. Detail Drawer — Update History &amp; Inline Edit</strong><br />Inspect exact Star Count and sanitized Markdown release notes, manage Group/Priority/Track Mode, pin Notification Channels, or update notes in place.</p>
      <a href="./04-detail-drawer.png">
        <img src="./04-detail-drawer.png" alt="FOSS Tracker Detail Drawer with Update History and Release Notes" width="100%" />
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><strong>5. Tracked Gists — Revisions &amp; Files</strong><br />Starred and manual GitHub Gists monitored by revision delta with included file languages listed in the Detail Drawer.</p>
      <a href="./05-tracked-gists.png">
        <img src="./05-tracked-gists.png" alt="FOSS Tracker Tracked Gists Smart View and Detail Drawer" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>6. Notification Channels &amp; Delivery Log</strong><br />Multi-instance Telegram Notification Channels showing <code>Enabled</code>, <code>Paused</code>, and <code>Failed</code> health states, Rule builder, and Notification Delivery log.</p>
      <a href="./06-notifications-channels.png">
        <img src="./06-notifications-channels.png" alt="FOSS Tracker Telegram Notification Channels and Delivery Log" width="100%" />
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><strong>7. Settings &amp; Embedded MCP Server</strong><br />Stars Sync preferences, live <code>/mcp</code> endpoint URL, copy-ready JSON config snippet, and Agent Setup Prompts.</p>
      <a href="./07-settings-mcp.png">
        <img src="./07-settings-mcp.png" alt="FOSS Tracker Settings Modal and Embedded MCP Server Configuration" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>8. Add Tracked Repo or Gist</strong><br />Auto-detects repository slugs or Gist URLs, assigning Group, Priority, Track Mode, and local update command.</p>
      <a href="./08-add-repo-modal.png">
        <img src="./08-add-repo-modal.png" alt="FOSS Tracker Add Tracked Repo Modal" width="100%" />
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><strong>9. Manage Ordered Groups</strong><br />Create, reorder, recolor, and organize custom Groups synced two ways with <code>config/config.yaml</code>.</p>
      <a href="./09-manage-groups-modal.png">
        <img src="./09-manage-groups-modal.png" alt="FOSS Tracker Manage Groups Modal" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>10. Excluded Repos &amp; One-Click Restore</strong><br />Search muted GitHub Stars with exclusion reasons and restore any repository directly back into the active feed.</p>
      <a href="./10-excluded-repos.png">
        <img src="./10-excluded-repos.png" alt="FOSS Tracker Excluded Repos View with Search and Restore" width="100%" />
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <p align="left"><strong>11. Responsive Mobile Layout (375px)</strong><br />Zero-overflow phone layout folding the sidebar into a three-column Menu popover.</p>
      <a href="./11-mobile-responsive.png">
        <img src="./11-mobile-responsive.png" alt="FOSS Tracker Mobile Responsive 375px View with Menu Popover" width="220" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>12. Optional Access Token Sign-In</strong><br />Clean authentication gate enabled automatically when <code>AUTH_TOKEN</code> is set for internet-exposed instances.</p>
      <a href="./12-login-screen.png">
        <img src="./12-login-screen.png" alt="FOSS Tracker Optional AUTH_TOKEN Sign In Screen" width="100%" />
      </a>
    </td>
  </tr>
</table>

_Regenerate locally against isolated deterministic mock servers via `pnpm screenshots`._
