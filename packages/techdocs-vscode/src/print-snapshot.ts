/* Evaluated in the isolated page after it renders. Print a static DOM copy
 * at the top level so Chromium paginates text instead of slicing an iframe.
 * The print copy has no executable content or navigation-capable embeds. */
export const PRINT_SNAPSHOT = `(() => {
    const copy = document.documentElement.cloneNode(true);
    const canvases = document.querySelectorAll('canvas');
    copy.querySelectorAll('canvas').forEach((node, i) => {
        const image = document.createElement('img');
        image.src = canvases[i].toDataURL();
        image.style.cssText = node.style.cssText;
        image.width = canvases[i].width; image.height = canvases[i].height;
        node.replaceWith(image);
    });
    copy.querySelectorAll('script, iframe, frame, object, embed, base, link, meta[http-equiv]').forEach(node => node.remove());
    copy.style.zoom = '1';
    const head = copy.querySelector('head');
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none';";
    head.prepend(policy);
    const style = document.createElement('style');
    style.textContent = '@page { margin: 12mm; } @media print { html,body{height:auto!important;overflow:visible!important;} h1,h2,h3,h4{break-after:avoid;} pre,tr,figure{break-inside:avoid;} *{-webkit-print-color-adjust:exact;print-color-adjust:exact;} }';
    head.append(style);
    return '<!doctype html>' + copy.outerHTML;
})()`;
