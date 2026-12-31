(function () {
    'use strict';
    if (window.FEPLinkInspector) return;
    const labels = window.fepLinkInspector || {};
    let panel = null;
    let refreshFrame = 0;
    let previewObserver = null;
    let observedDocument = null;
    let activeFilter = 'issues';
    let searchTerm = '';
    const expandedItems = new Set();
    const itemKey = item => [item.id, item.href, item.label].join('|');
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
    function isNonNavigationControl(anchor) {
        const widget = widgetFor(anchor);
        const type = (widget?.getAttribute('data-widget_type') || '').toLowerCase();
        const href = text(anchor.getAttribute('href'));
        // Ultimate Addons image accordion uses its "En voir plus" control to open
        // the item/template, not to navigate to a destination.
        return type === 'ucaddon_image_accodion' && (!href || /^javascript:void\\(0\\);?$/i.test(href));
    }
    function isDisclosureTrigger(anchor) {
        if (anchor.closest('.elementor-accordion-title, .elementor-tab-title, .elementor-toggle-title, .e-n-accordion-item-title')) return true;
        const role = (anchor.getAttribute('role') || '').toLowerCase();
        const controls = anchor.getAttribute('aria-controls');
        const expanded = anchor.getAttribute('aria-expanded');
        const widget = widgetFor(anchor);
        const type = (widget?.getAttribute('data-widget_type') || '').toLowerCase();
        return role === 'button' && !!(controls || expanded) && /accordion|toggle|tabs?/.test(type);
    }
    function widgetPath(widget) {
        const elements = [];
        let current = widget;
        while (current?.matches?.('.elementor-element[data-id]')) {
            const id = current.getAttribute('data-id') || '';
            const rawType = current.getAttribute('data-widget_type') || current.getAttribute('data-element_type') || 'element';
            const type = rawType.split('.')[0].replace(/^elementor-/, '');
            elements.unshift(type + (id ? ' (ID ' + id + ')' : ''));
            current = current.parentElement?.closest?.('.elementor-element[data-id]');
        }
        return elements.join('  ›  ') || (widgetLabel(widget) + (widget?.getAttribute('data-id') ? ' (ID ' + widget.getAttribute('data-id') + ')' : ''));
    }
    function scan(doc) {
        const results = [];
        const destinations = new Map();
        const linkedWidgets = new Set();
        doc.querySelectorAll('a[href]').forEach(anchor => {
            if (isDisclosureTrigger(anchor) || isNonNavigationControl(anchor)) return;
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
            const item = { id, label, href, kind, issue, widgetLabel: widgetLabel(widget), widgetPath: widgetPath(widget), widget };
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
            if (isNonNavigationControl(node)) return;
            const widget = widgetFor(node);
            if (!widget) return;
            const id = widget.getAttribute('data-id') || '';
            results.push({
                id,
                label: text(node.getAttribute('aria-label') || node.textContent) || labels.noLabel || 'Lien sans intitulé',
                href: '', kind: 'link', issue: 'empty', widgetLabel: widgetLabel(widget), widgetPath: widgetPath(widget), widget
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
        destinations.forEach((group, href) => {
            if (group.length > 1) group.forEach(item => { item.sharedCount = group.length; item.sharedHref = href; });
        });
        return results;
    }
    function status(item) {
        if (item.issue === 'empty') return [labels.empty || 'Destination manquante', 'is-error'];
        if (item.issue === 'missing-anchor') return [labels.missingAnchor || 'Ancre inexistante', 'is-error'];
        if (item.sharedCount) return [(labels.sharedDestination || 'Destination commune') + ' · ' + item.sharedCount, 'is-shared'];
        if (item.kind === 'external') return [labels.external || 'Lien externe', 'is-neutral'];
        if (item.kind === 'anchor') return [labels.anchor || 'Ancre locale', 'is-neutral'];
        return [labels.valid || 'Lien détecté', 'is-neutral'];
    }
    function selectWidget(item) {
        const container = window.elementor?.getContainer?.(item.id);
        if (!container || !window.$e?.run) return false;
        try {
            window.$e.run('document/elements/select', { container });
            return true;
        } catch (_) { return false; }
    }
    function highlightWidget(item) {
        const widget = item.widget;
        if (!widget) return false;
        widget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        widget.classList.add('fep-li-highlight');
        window.setTimeout(() => widget.classList.remove('fep-li-highlight'), 2200);
        return true;
    }
    function close() { previewObserver?.disconnect(); previewObserver = null; observedDocument = null; panel?.remove(); panel = null; }
    function makeButton(label, className, handler) { const button = document.createElement('button'); button.type = 'button'; button.className = className; button.textContent = label; button.addEventListener('click', handler); return button; }
    function createItem(item) {
        const info = status(item);
        const card = document.createElement('article');
        card.className = 'fep-li-card';
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'fep-li-item';
        row.setAttribute('aria-expanded', 'false');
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
        source.textContent = (labels.widget || 'Widget') + ' : ' + item.widgetLabel;
        const hint = document.createElement('span');
        hint.className = 'fep-li-open-hint';
        hint.textContent = labels.openDetails || 'Cliquez pour afficher où se trouve cet élément et les actions disponibles.';
        row.append(name, destination, badge, source, hint);
        const details = document.createElement('div');
        details.className = 'fep-li-details';
        const key = itemKey(item);
        details.hidden = !expandedItems.has(key);
        row.setAttribute('aria-expanded', details.hidden ? 'false' : 'true');
        const locationTitle = document.createElement('strong');
        locationTitle.textContent = labels.location || 'Emplacement dans la structure Elementor';
        const location = document.createElement('p');
        location.textContent = item.widgetPath || item.widgetLabel;
        const destinationTitle = document.createElement('strong');
        destinationTitle.textContent = labels.destination || 'Destination exacte';
        const exactDestination = document.createElement('p');
        exactDestination.className = 'fep-li-exact-destination';
        exactDestination.textContent = item.href || labels.noDestination || 'Aucune destination';
        const actions = document.createElement('div');
        actions.className = 'fep-li-actions';
        const locate = makeButton(labels.locate || 'Repérer dans l’aperçu', 'fep-li-action', () => {
            const found = highlightWidget(item);
            feedback.textContent = found ? (labels.highlighted || 'Élément repéré dans l’aperçu.') : (labels.cannotLocate || 'Impossible de repérer cet élément dans l’aperçu.');
        });
        const select = makeButton(labels.select || 'Sélectionner dans Elementor', 'fep-li-action', () => {
            const selected = selectWidget(item);
            feedback.textContent = selected ? (labels.selected || 'Demande de sélection envoyée à Elementor.') : (labels.selectUnavailable || 'La sélection directe n’est pas disponible pour cet élément. Utilisez « Repérer dans l’aperçu ».');
        });
        actions.append(locate, select);
        if (item.href && /^(https?:|mailto:|tel:)/i.test(item.href)) {
            const open = makeButton(labels.openDestination || 'Ouvrir la destination', 'fep-li-action fep-li-action-secondary', () => {
                window.open(item.href, '_blank', 'noopener,noreferrer');
            });
            actions.append(open);
        }
        const feedback = document.createElement('p');
        feedback.className = 'fep-li-feedback';
        details.append(locationTitle, location, destinationTitle, exactDestination, actions, feedback);
        row.addEventListener('click', () => {
            const shouldOpen = details.hidden;
            details.hidden = !shouldOpen;
            if (shouldOpen) expandedItems.add(key);
            else expandedItems.delete(key);
            row.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
            hint.textContent = shouldOpen ? (labels.closeDetails || 'Détails affichés. Cliquez pour les masquer.') : (labels.openDetails || 'Cliquez pour afficher où se trouve cet élément et les actions disponibles.');
        });
        card.append(row, details);
        return card;
    }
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
        const issues = items.filter(item => item.issue);
        const groups = new Map();
        items.filter(item => item.sharedCount).forEach(item => { if (!groups.has(item.sharedHref)) groups.set(item.sharedHref, []); groups.get(item.sharedHref).push(item); });
        panel.querySelector('.fep-li-summary').textContent = items.length + ' ' + (labels.linksFound || 'liens analysés') + ' · ' + issues.length + ' ' + (labels.errors || 'anomalies') + ' · ' + groups.size + ' ' + (labels.sharedGroups || 'destinations communes');
        panel.querySelectorAll('[data-fep-li-filter]').forEach(button => { const selected = button.dataset.fepLiFilter === activeFilter; button.classList.toggle('is-active', selected); button.setAttribute('aria-pressed', selected ? 'true' : 'false'); });
        results.replaceChildren(); const term = searchTerm.toLocaleLowerCase();
        if (activeFilter === 'shared') { const shown = [...groups.entries()].filter(([href, group]) => !term || [href, ...group.map(item => item.label + ' ' + item.widgetLabel)].join(' ').toLocaleLowerCase().includes(term)); if (!shown.length) { results.textContent = labels.noShared || 'Aucune destination commune trouvée.'; return; } shown.forEach(([href, group]) => { const section = document.createElement('section'); section.className = 'fep-li-group'; const heading = document.createElement('strong'); heading.textContent = group.length + ' ' + (labels.uses || 'utilisations de cette destination'); const destination = document.createElement('p'); destination.className = 'fep-li-destination'; destination.textContent = href; section.append(heading, destination); group.forEach(item => section.append(createItem(item))); results.append(section); }); return; }
        const visible = items.filter(item => (activeFilter !== 'issues' || !!item.issue) && (!term || [item.label, item.href, item.widgetLabel, item.widgetPath].join(' ').toLocaleLowerCase().includes(term)));
        if (!visible.length) { results.textContent = activeFilter === 'issues' ? (labels.noIssues || 'Aucune anomalie détectée. Les destinations communes ne sont pas des erreurs.') : (labels.noMatches || 'Aucun lien ne correspond à cette recherche.'); return; }
        visible.forEach(item => results.append(createItem(item)));
    }
    function toggle() {
        if (panel) { close(); return; }
        panel = document.createElement('section');
        panel.className = 'fep-li-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', labels.title || 'Inspecteur des liens');
        const header = document.createElement('header');
        header.className = 'fep-li-header';
        const titleWrap = document.createElement('span'); titleWrap.className = 'fep-li-title';
        const icon = document.createElement('span'); icon.className = 'dashicons dashicons-admin-links'; icon.setAttribute('aria-hidden', 'true');
        const title = document.createElement('strong'); title.textContent = labels.title || 'Inspecteur des liens'; titleWrap.append(icon, title);
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'fep-li-close';
        closeButton.setAttribute('aria-label', labels.close || 'Fermer');
        closeButton.textContent = '×';
        closeButton.addEventListener('click', close);
        header.append(titleWrap, closeButton);
        // Drag the floating inspector by its header without interfering with controls.
        header.addEventListener('pointerdown', event => {
            if (event.target.closest('button')) return;
            const rect = panel.getBoundingClientRect();
            const offsetX = event.clientX - rect.left;
            const offsetY = event.clientY - rect.top;
            header.setPointerCapture?.(event.pointerId);
            const move = moveEvent => {
                panel.style.left = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, moveEvent.clientX - offsetX)) + 'px';
                panel.style.top = Math.max(0, Math.min(window.innerHeight - 80, moveEvent.clientY - offsetY)) + 'px';
                panel.style.right = 'auto';
            };
            const stop = () => {
                header.removeEventListener('pointermove', move);
                header.removeEventListener('pointerup', stop);
                header.removeEventListener('pointercancel', stop);
            };
            header.addEventListener('pointermove', move);
            header.addEventListener('pointerup', stop);
            header.addEventListener('pointercancel', stop);
        });
        const help = document.createElement('p');
        help.className = 'fep-li-help';
        help.textContent = labels.help || 'Les anomalies sont séparées des destinations communes. Cliquez sur un lien pour retrouver son widget dans Elementor.';
        const guide = document.createElement('details');
        guide.className = 'fep-li-guide';
        const guideTitle = document.createElement('summary');
        guideTitle.textContent = labels.guideTitle || 'Comprendre les résultats';
        const guideContent = document.createElement('div');
        guideContent.className = 'fep-li-guide-content';
        const guideText = document.createElement('p');
        guideText.textContent = labels.guideText || 'Liens analysés : chaque lien trouvé dans un widget de la page. Anomalies : liens sans adresse ou liens vers une ancre absente. Destinations communes : une même adresse utilisée à plusieurs endroits. Ce dernier cas est informatif, pas une erreur.';
        const filterHelp = document.createElement('ul');
        [
            labels.issuesHelp || 'À corriger — affiche uniquement les liens qui semblent cassés ou incomplets.',
            labels.allHelp || 'Tous les liens — affiche chaque lien détecté, avec son adresse et le widget qui le contient.',
            labels.sharedHelp || 'Destinations communes — regroupe les adresses utilisées plusieurs fois et montre les widgets concernés.'
        ].forEach(value => { const li = document.createElement('li'); li.textContent = value; filterHelp.append(li); });
        guideContent.append(guideText, filterHelp);
        guide.append(guideTitle, guideContent);
        const summary = document.createElement('p');
        summary.className = 'fep-li-summary';
        summary.textContent = labels.scanning || 'Analyse de la page…';
        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'fep-li-refresh';
        refresh.textContent = labels.refresh || 'Actualiser';
        refresh.addEventListener('click', render);
        const filters = document.createElement('nav'); filters.className = 'fep-li-filters'; filters.setAttribute('aria-label', labels.filtersLabel || 'Filtrer les liens');
        [['issues', labels.issuesTab || 'À corriger'], ['all', labels.allTab || 'Tous les liens'], ['shared', labels.sharedTab || 'Destinations communes']].forEach(([id, label]) => { const button = makeButton(label, 'fep-li-filter', () => { activeFilter = id; render(); }); button.dataset.fepLiFilter = id; filters.append(button); });
        const search = document.createElement('input'); search.className = 'fep-li-search'; search.type = 'search'; search.placeholder = labels.search || 'Rechercher un lien, une destination ou un widget'; search.setAttribute('aria-label', search.placeholder); search.addEventListener('input', () => { searchTerm = search.value; render(); });
        const results = document.createElement('div'); results.className = 'fep-li-results'; panel.append(header, help, guide, summary, filters, search, refresh, results);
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
