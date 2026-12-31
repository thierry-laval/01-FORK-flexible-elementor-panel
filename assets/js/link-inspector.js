(function () {
    'use strict';
    if (window.FEPLinkInspector) return;
    const labels = window.fepLinkInspector || {};
    let panel = null;
    let refreshFrame = 0;
    let previewObserver = null;
    let observedDocument = null;
    const text = value => String(value || '').replace(/\s+/g, ' ').trim();
    const decode = value => { try { return decodeURIComponent(value); } catch (_) { return value; } };
    const widgetFor = node => node.closest('.elementor-element[data-id]');
    function widgetLabel(widget) {
        if (!widget) return labels.unknownWidget || 'Élément inconnu';
        const type = widget.getAttribute('data-widget_type') || widget.getAttribute('data-element_type') || 'elementor';
        const button = widget.querySelector('.elementor-button, a');
        const image = widget.querySelector('img');
        const content = text(button?.getAttribute('aria-label') || button?.textContent || image?.getAttribute('alt'));
        return type.split('.')[0] + (content ? ' — ' + content.slice(0, 64) : '');
    }
    function scan(doc) {
        const results = [];
        const destinations = new Map();
        const linkedWidgets = new Set();
        doc.querySelectorAll('a[href]').forEach(anchor => {
            const widget = widgetFor(anchor);
            if (!widget) return;
            const id = widget.getAttribute('data-id') || '';
            const href = text(anchor.getAttribute('href'));
            const label = text(anchor.getAttribute('aria-label') || anchor.textContent ||
                anchor.querySelector('img')?.getAttribute('alt') || anchor.getAttribute('title')) ||
                labels.noLabel || 'Lien sans intitulé';
            let kind = 'internal';
            let issue = '';
            if (!href) issue = 'empty';
            else if (href.startsWith('#')) {
                kind = 'anchor';
                if (!href.slice(1) || !doc.getElementById(decode(href.slice(1)))) issue = 'missing-anchor';
            } else {
                try {
                    const parsed = new URL(href, doc.location.href);
                    kind = parsed.origin === doc.location.origin ? 'internal' :
                        (/^https?:$/.test(parsed.protocol) ? 'external' : 'other');
                } catch (_) { kind = 'other'; }
            }
            const item = { id, label, href, kind, issue, widgetLabel: widgetLabel(widget), widget };
            results.push(item);
            if (href && !/^(mailto:|tel:|#)/i.test(href)) {
                let key = href;
                try { key = new URL(href, doc.location.href).href; } catch (_) {}
                const group = destinations.get(key) || [];
                group.push(item);
                destinations.set(key, group);
            }
            linkedWidgets.add(id);
        });
        doc.querySelectorAll('.elementor-widget a:not([href]), .elementor-widget [role="link"]:not([href])').forEach(node => {
            const widget = widgetFor(node);
            if (!widget) return;
            const id = widget.getAttribute('data-id') || '';
            results.push({
                id,
                label: text(node.getAttribute('aria-label') || node.textContent) || labels.noLabel || 'Lien sans intitulé',
                href: '', kind: 'link', issue: 'empty', widgetLabel: widgetLabel(widget), widget
            });
            linkedWidgets.add(id);
        });
        doc.querySelectorAll('.elementor-widget-button').forEach(buttonWidget => {
            const widget = widgetFor(buttonWidget);
            if (!widget) return;
            const id = widget.getAttribute('data-id') || '';
            if (linkedWidgets.has(id)) return;
            const button = buttonWidget.querySelector('.elementor-button');
            if (button && !text(button.getAttribute('href'))) {
                results.push({
                    id, label: text(button.textContent) || labels.unnamedButton || 'Bouton sans intitulé',
                    href: '', kind: 'button', issue: 'empty', widgetLabel: widgetLabel(widget), widget
                });
            }
        });
        destinations.forEach(group => {
            if (group.length > 1) group.forEach(item => { item.sharedCount = group.length; });
        });
        return results;
    }
    function status(item) {
        if (item.issue === 'empty') return [labels.empty || 'Destination manquante', 'is-error'];
        if (item.issue === 'missing-anchor') return [labels.missingAnchor || 'Ancre inexistante', 'is-error'];
        if (item.duplicate) return [labels.duplicate || 'Destination répétée', 'is-warning'];
        if (item.kind === 'external') return [labels.external || 'Lien externe', 'is-neutral'];
        if (item.kind === 'anchor') return [labels.anchor || 'Ancre locale', 'is-neutral'];
        return [labels.valid || 'Lien détecté', 'is-neutral'];
    }
    function selectWidget(item) {
        if (/session (a|has) expir[ée]e?/i.test(document.body?.innerText || '')) {
            const notice = document.createElement('p');
            notice.className = 'fep-li-notice';
            notice.textContent = labels.sessionExpired || 'Reconnectez-vous à WordPress puis rechargez Elementor pour sélectionner un widget.';
            panel?.querySelector('.fep-li-results')?.prepend(notice);
            return;
        }
        const container = window.elementor?.getContainer?.(item.id);
        if (container && window.$e?.run) {
            try { window.$e.run('document/elements/select', { container }); return; } catch (_) {}
        }
        if (item.widget) {
            item.widget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            item.widget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: item.widget.ownerDocument.defaultView }));
        }
    }
    function close() { previewObserver?.disconnect(); previewObserver = null; observedDocument = null; panel?.remove(); panel = null; }
    function render() {
        if (!panel) return;
        const doc = document.getElementById('elementor-preview-iframe')?.contentDocument;
        const results = panel.querySelector('.fep-li-results');
        if (!doc?.body) { results.textContent = labels.previewUnavailable || 'Aperçu indisponible.'; return; }
        if (observedDocument !== doc) {
            previewObserver?.disconnect();
            observedDocument = doc;
            if (window.MutationObserver && doc.body) {
                previewObserver = new window.MutationObserver(scheduleRender);
                previewObserver.observe(doc.body, { childList: true, subtree: true, attributes: true, characterData: true });
            }
        }
        const items = scan(doc);
        const help = panel.querySelector('.fep-li-help');
        if (help) help.textContent = labels.help || 'Cliquez sur une ligne pour retrouver le widget dans Elementor. Les destinations partagées ne sont pas forcément des erreurs.';
        panel.querySelector('.fep-li-summary').textContent =
            items.length + ' ' + (labels.linksFound || 'liens trouvés') + ' · ' +
            items.filter(item => item.issue).length + ' ' + (labels.errors || 'problèmes') + ' · ' +
            items.filter(item => item.duplicate).length + ' ' + (labels.duplicates || 'répétitions');
        results.replaceChildren();
        if (!items.length) { results.textContent = labels.noLinks || 'Aucun lien détecté dans cette page.'; return; }
        items.forEach(item => {
            const info = status(item);
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'fep-li-item';
            const name = document.createElement('span');
            name.className = 'fep-li-name';
            name.textContent = item.label;
            const destination = document.createElement('span');
            destination.className = 'fep-li-destination';
            destination.textContent = item.href || labels.noDestination || 'Aucune destination';
            const badge = document.createElement('span');
            badge.className = 'fep-li-status ' + info[1];
            badge.textContent = info[0];
            const source = document.createElement('span');
            source.className = 'fep-li-widget';
            source.textContent = item.widgetLabel;
            row.append(name, destination, badge, source);
            row.addEventListener('click', () => selectWidget(item));
            results.append(row);
        });
    }
    function toggle() {
        if (panel) { close(); return; }
        panel = document.createElement('section');
        panel.className = 'fep-li-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', labels.title || 'Inspecteur des liens');
        const header = document.createElement('header');
        header.className = 'fep-li-header';
        const title = document.createElement('strong');
        title.textContent = labels.title || 'Inspecteur des liens';
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'fep-li-close';
        closeButton.setAttribute('aria-label', labels.close || 'Fermer');
        closeButton.textContent = '×';
        closeButton.addEventListener('click', close);
        header.append(title, closeButton);
        const help = document.createElement('p');
        help.className = 'fep-li-help';
        help.textContent = labels.help || 'Cliquez sur une ligne pour retrouver le widget dans Elementor. Les destinations partagées ne sont pas forcément des erreurs.';
        const summary = document.createElement('p');
        summary.className = 'fep-li-summary';
        summary.textContent = labels.scanning || 'Analyse de la page…';
        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'fep-li-refresh';
        refresh.textContent = labels.refresh || 'Actualiser';
        refresh.addEventListener('click', render);
        const results = document.createElement('div');
        results.className = 'fep-li-results';
        panel.append(header, help, summary, refresh, results);
        document.body.append(panel);
        render();
    }
    function scheduleRender() {
        if (!panel) return;
        cancelAnimationFrame(refreshFrame);
        refreshFrame = requestAnimationFrame(render);
    }
    window.FEPLinkInspector = { toggle, close, refresh: render, scan };
    function initialize(editor) {
        editor?.on?.('preview:loaded', scheduleRender);
        editor?.on?.('document:loaded', scheduleRender);
    }
    window.addEventListener('elementor:init', () => initialize(window.elementor), { once: true });
    if (window.elementor) initialize(window.elementor);
    window.addEventListener('resize', scheduleRender);
}());
