# Connecticut ZIP / city model (Fresh Session)

Used for petition **city + ZIP + GPS** (not IP — use a Norwalk/CT VPN for that).

## Mix (each fill)

| Tier | Share | What |
|------|------:|------|
| **norwalk** | **70%** | City of Norwalk residential ZIPs only |
| **metro** | **22%** | Surrounding CT (Westport, Stamford, Fairfield, Bridgeport, …) |
| **out** | **8%** | Rest of Connecticut (Hartford, New Haven, Waterbury, …) |

City and ZIP are always paired (no Stamford ZIP labeled “Norwalk”).

## Norwalk proper ZIPs
`06850`, `06851`, `06853`, `06854`, `06855`  
(Common residential codes get a little extra weight.)

## Metro examples
Westport, Weston, Wilton, New Canaan, Darien, Stamford, Greenwich, Fairfield, Southport, Bridgeport, Stratford, Trumbull, Shelton, Monroe, Easton, Redding, Ridgefield, Bethel, Danbury, Newtown, Brookfield, Milford, Orange.

## Notes
- Fill accepts any CT ZIP `06000–06999`.
- Reload the Chrome extension after editing `identity.js`.
- For the VM: copy updated `identity.js` (or run `Patch-Add-Comments.ps1` with this file) and **keep the VM’s version number**.
