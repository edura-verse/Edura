// The meeting recorder's frame clock. A worker's timer keeps 15 ticks a second when the tab is in
// the background (the page's own timers drop to one a second there, which would freeze the video).
setInterval(() => postMessage(0), 1000 / 15);
