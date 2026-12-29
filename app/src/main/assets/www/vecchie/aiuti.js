// What a WebView as old as Chrome 55 lacks and the pages use. Loaded only by avvio.js, only there.
(function () {
    'use strict';
    var agg = function (su, nome, f) {
        if (!su[nome]) Object.defineProperty(su, nome, { value: f, writable: true, configurable: true });
    };

    agg(Object, 'fromEntries', function (coppie) {
        var o = {};
        Array.from(coppie).forEach(function (c) { o[c[0]] = c[1]; });
        return o;
    });
    agg(Object, 'hasOwn', function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); });

    var a = function (i) {
        var n = Math.trunc(i) || 0;
        if (n < 0) n += this.length;
        return n < 0 || n >= this.length ? undefined : this[n];
    };
    agg(Array.prototype, 'at', a);
    agg(String.prototype, 'at', a);
    agg(Array.prototype, 'flat', function (livelli) {
        var n = livelli === undefined ? 1 : Number(livelli) || 0;
        return this.reduce(function (v, x) { return v.concat(Array.isArray(x) && n > 0 ? x.flat(n - 1) : [x]); }, []);
    });
    agg(Array.prototype, 'flatMap', function (f, io) {
        return this.reduce(function (v, x, i, tutti) { return v.concat(f.call(io, x, i, tutti)); }, []);
    });

    var riempi = function (davanti) {
        return function (lungo, con) {
            var s = String(this), c = con === undefined ? ' ' : String(con), manca = (lungo >> 0) - s.length;
            if (manca <= 0 || !c) return s;
            var r = c.repeat(Math.ceil(manca / c.length)).slice(0, manca);
            return davanti ? r + s : s + r;
        };
    };
    agg(String.prototype, 'padStart', riempi(true));
    agg(String.prototype, 'padEnd', riempi(false));
    // All the matches at once: the pages only walk them or spread them.
    agg(String.prototype, 'matchAll', function (re) {
        var r = new RegExp(re.source, re.flags.indexOf('g') < 0 ? re.flags + 'g' : re.flags), v = [], m;
        while ((m = r.exec(this))) {
            v.push(m);
            if (m[0] === '') r.lastIndex++;
        }
        return v;
    });

    // Before Chrome 70 sort() may swap elements that compare equal; the pages count on their order.
    var ordina = Array.prototype.sort;
    var stabile = (function () {
        var v = [];
        for (var i = 0; i < 600; i++) v.push({ k: i % 3, i: i });
        ordina.call(v, function (x, y) { return x.k - y.k; });
        for (var j = 1; j < v.length; j++) if (v[j - 1].k === v[j].k && v[j - 1].i > v[j].i) return false;
        return true;
    })();
    if (!stabile) {
        Array.prototype.sort = function (confronta) {
            if (typeof confronta !== 'function' || !Array.isArray(this)) return ordina.apply(this, arguments);
            var coppie = [], vuoti = 0, lungo = this.length, i;
            for (i = 0; i < lungo; i++) {
                if (!(i in this) || this[i] === undefined) vuoti++; else coppie.push({ v: this[i], i: i });
            }
            ordina.call(coppie, function (x, y) { return confronta(x.v, y.v) || x.i - y.i; });
            for (i = 0; i < coppie.length; i++) this[i] = coppie[i].v;
            for (; i < lungo && vuoti > 0; i++) this[i] = undefined;
            return this;
        };
    }

    // scrollIntoView({ block: 'center' }) is read here as "to the top", which hides what the tutorial points at.
    if (window.Element && !('scrollBehavior' in document.documentElement.style)) {
        var porta = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (come) {
            if (!come || typeof come !== 'object' || come.block !== 'center') return porta.apply(this, arguments);
            var r = this.getBoundingClientRect();
            window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
        };
    }

    if (window.Blob) {
        agg(Blob.prototype, 'arrayBuffer', function () {
            var blob = this;
            return new Promise(function (ok, no) {
                var l = new FileReader();
                l.onload = function () { ok(l.result); };
                l.onerror = function () { no(l.error); };
                l.readAsArrayBuffer(blob);
            });
        });
        // An Excel file is a zip and nothing here can open one.
        if (!window.DecompressionStream) {
            Blob.prototype.stream = function () {
                throw new Error('Su questo telefono non riesco ad aprire i file Excel: esporta un CSV dalla banca.');
            };
        }
    }
})();
