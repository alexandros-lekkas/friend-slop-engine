/** A clock browsers do not slow down in a hidden tab, as they do with a page's own timers. */
let timer: ReturnType<typeof setInterval> | undefined;
onmessage = (e: MessageEvent<number>) => {
  clearInterval(timer);
  timer = setInterval(() => postMessage(0), e.data);
};
