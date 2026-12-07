export function installScrollbarActivity() {
  const idleTimers = new WeakMap<Element, number>();

  document.addEventListener('scroll', event => {
    const scroller = event.target === document ? document.documentElement : event.target;
    if (!(scroller instanceof HTMLElement)) return;

    scroller.dataset.scrolling = '';
    window.clearTimeout(idleTimers.get(scroller));
    idleTimers.set(scroller, window.setTimeout(() => {
      delete scroller.dataset.scrolling;
      idleTimers.delete(scroller);
    }, 650));
  }, { capture: true, passive: true });
}
