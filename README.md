# Donner truck map

Can a truck get over Donner right now?

One page for a normal five-axle tractor and trailer on I-80, with a separate answer westbound and eastbound: **Open, Max chains, Trucks held, Closed** or **Unknown**. Under each answer is Caltrans' own wording and its time.

**Not official.** Posted signs and officers win. Check [Caltrans QuickMap](https://quickmap.dot.ca.gov/), call Caltrans at 800-427-7623, or see [Nevada 511](https://www.nvroads.com/).

First version: status, chain control points, cameras and weather alerts. It covers California to the state line, plus Caltrans' signs just inside Nevada. It does not know about Nevada road closures.

## How it decides

- It reads two Caltrans sources: the chain control signs and the I-80 road report. The worse answer wins.
- **Old or missing data is unknown, never open.** Open and Max chains need both sources to be fresh. One fresh source is enough for Closed or Trucks held.
- A closure to single drive axle tractors pulling doubles is not a closure for this truck. Wording it can't sort is shown and marked unknown.
- Chains required with no truck level given is also unknown.
- A closure to all tractor-semitrailers shows as Trucks held, because cars may still be moving.

## Maximum ages

Except for the camera list, each is judged by the feed's own timestamp, not by when it was fetched.

| Feed | Oldest allowed | How it gets here |
|---|---|---|
| Chain control signs | 15 minutes | Browser, direct |
| I-80 road report | 30 minutes | Scheduled job, because Caltrans doesn't allow browser access |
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

Then open http://localhost:8080. The snapshot goes stale after 30 minutes; run it again for a current road report.

## Publishing

Off for now. To turn it on: make the repo public, set Pages to deploy from GitHub Actions, and add a repository variable `PAGES_ENABLED` set to `true`. The job then saves the road report and publishes every 10 minutes. GitHub can run it late, in which case the page goes to unknown.

## Credits and license

Road data and cameras from [Caltrans](https://cwwp2.dot.ca.gov/), alerts from the [National Weather Service](https://www.weather.gov/), map © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), drawn with [Leaflet](https://leafletjs.com/) (BSD 2-Clause, in `vendor/leaflet`).

Licensed under the GNU General Public License, version 3 or later. See [LICENSE](LICENSE). To suggest a change, see [CONTRIBUTING.md](CONTRIBUTING.md).
