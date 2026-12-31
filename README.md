# Donner truck map

Can a truck get over Donner right now? **See the page: https://stevejun1986.github.io/donner-truck-map/**

One page for a normal five-axle tractor and trailer on I-80, with a separate answer westbound and eastbound: **No chains, Chains required, Max chains, Trucks held, Closed** or **Unknown**. Under each answer is Caltrans' own wording and its time.

**Not official.** Posted signs and officers win. Check [Caltrans QuickMap](https://quickmap.dot.ca.gov/), call Caltrans at 800-427-7623, or see [Nevada 511](https://www.nvroads.com/).

It shows what Caltrans publishes for I-80 within 65 miles of the summit, westbound first: status, chain control points, roadside message signs, lane and ramp closures, and cameras. Weather alerts are added from the National Weather Service. It covers California to the state line, plus Caltrans' signs just inside Nevada. It does not know about Nevada road closures.

Caltrans' road weather stations are left out: when checked on December 31, 2026, that feed had not updated since May.

## Chain control colors

The boxes at the top, one for each direction:

- **Green:** no chains.
- **Yellow:** chains required, up to max chains.
- **Red:** I-80 is closed or trucks are held, at the state line or anywhere else in range.
- **Grey:** unknown, because a source is missing, old or can't be sorted. Don't read it as clear.

## How it decides

- It reads two Caltrans sources: the chain control signs and the I-80 road report. The worse answer wins.
- **Old or missing data is unknown, never clear.** No chains, Chains required and Max chains need both sources to be fresh. One fresh source is enough for Closed or Trucks held.
- A closure to single drive axle tractors pulling doubles is not a closure for this truck. Wording it can't sort is shown and marked unknown.
- Chains required with no truck level given shows as Chains required, with a note that Caltrans doesn't say max.
- Message signs and lane closures are shown but don't change the answer.
- A closure to all tractor-semitrailers shows as Trucks held, because cars may still be moving.

## Maximum ages

Except for the camera list, each is judged by the feed's own timestamp, not by when it was fetched.

| Feed | Oldest allowed | How it gets here |
|---|---|---|
| Chain control signs | 15 minutes | Browser, direct |
| I-80 road report | 30 minutes | Scheduled job, because Caltrans doesn't allow browser access |
| Message signs | 15 minutes | Browser, direct |
| Lane and ramp closures | 30 minutes | Scheduled job, because the full list is about 700 KB |
| Weather alerts | 15 minutes | Browser, direct |
| Camera stills | 15 minutes, then greyed and marked old | Browser, direct, when tapped |
| Camera list (names, places, in service or not) | 24 hours, by when it was saved | Scheduled job, or the browser directly if that copy is missing or old |

The limits are in `js/status.js`. The page rechecks ages every 30 seconds and fetches again every 2 minutes. A feed that hasn't changed isn't downloaded again.

## Run it

Needs Node 22 or later, and Python 3 for the local server. There is nothing to install.

```bash
npm test
```

```bash
npm run snapshot
```

```bash
npm run serve
```

Then open http://localhost:8080. The snapshot goes stale after 30 minutes; run it again for a current road report and closures.

## Publishing

A GitHub Actions job saves the road report, closures and camera list and publishes the page, on every push to `main` and on a 10-minute timer. GitHub can run the timer late. If the road report gets too old, the page goes to unknown unless the chain control signs show a closure or hold.

Publishing is on while the repository variable `PAGES_ENABLED` is `true` and Pages is set to deploy from GitHub Actions. To stop it, change the variable to `false`. The last published page stays up, and its road report ages out.

## Credits and license

Road data and cameras from [Caltrans](https://cwwp2.dot.ca.gov/), alerts from the [National Weather Service](https://www.weather.gov/), map © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), drawn with [Leaflet](https://leafletjs.com/) (BSD 2-Clause, in `vendor/leaflet`).

Licensed under the GNU General Public License, version 3 or later. See [LICENSE](LICENSE). To suggest a change, open an issue; see [CONTRIBUTING.md](CONTRIBUTING.md).
