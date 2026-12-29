// Chooses which copy of the pages to load; written so that any WebView can read it (see docs/android-7.md).
// A WebView that understands what the pages use gets them as they are; an older one (Android 7 ships Chrome 55)
// gets the translated copy in vecchie/, the functions it lacks and a layout without grids.
(function () {
    var nuova = false;
    try {
        new Function('a', 'a ||= {}; return a?.b');
        nuova = typeof Object.hasOwn === 'function' && typeof [].at === 'function';
    } catch (e) { /* an old WebView */ }
    var pagine = document.currentScript.getAttribute('data-pagine').split(' ');
    var html = nuova ? '' : '<link rel="stylesheet" href="vecchie/vecchie.css"><script src="vecchie/aiuti.js"><\/script>';
    for (var i = 0; i < pagine.length; i++) html += '<script src="' + (nuova ? '' : 'vecchie/') + pagine[i] + '"><\/script>';
    document.write(html);
})();
