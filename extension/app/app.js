(function () {
	'use strict';

	var CFG = window.SG_APP_CONFIG;
	var Bridge = window.SGBridge;
	var Backend = window.SGBackend;
	var DK = window.SGDigikala;
	var root = document.getElementById('salamgate-app');
	var ASSETS = 'assets/';

	Bridge.ready();

	var PAY = Backend.PAY;
	var STATUS = { NEW: 7, SUBMITTED: 8, SHIPPED: 9, DELIVERED: 10, POSTMAN: 11, RETURNED: 12, DELETED: 44 };
	var LARGE_BOX = 37;
	var MAX_DIMENSION = 100;
	var BULK_LIMIT = 100;
	var WEIGHT = { MIN: 50, MAX: 30000 };
	var CUR = { code: 'IRT', label: 'تومان', rial_per_unit: 10 };

	var state = {
		boot: null,
		locations: null,
		cityIndex: null,
		shell: null,
		dkRows: {}
	};

	function weightError(grams) {
		if (!grams) {
			return 'وزن مرسوله رو وارد کن.';
		}
		if (grams < WEIGHT.MIN) {
			return 'وزن مرسوله باید حداقل ۵۰ گرم باشه.';
		}
		if (grams > WEIGHT.MAX) {
			return 'وزن مرسوله حداکثر ۳۰ کیلوگرم (۳۰٬۰۰۰ گرم) می‌تونه باشه.';
		}
		return '';
	}

	function dimensionsError(packaging) {
		if (Number(packaging.box_type_id) !== LARGE_BOX) {
			return '';
		}
		var d = packaging.dimensions || {};
		var sides = [d.length, d.width, d.height];
		if (sides.some(function (side) { return !side; })) {
			return 'طول، عرض و ارتفاع کارتن رو وارد کن.';
		}
		if (sides.some(function (side) { return side > MAX_DIMENSION; })) {
			return 'هر بُعد کارتن حداکثر ' + fa(MAX_DIMENSION) + ' سانتی‌متر می‌تونه باشه.';
		}
		return '';
	}

	function esc(value) {
		return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
		});
	}

	function fa(n) {
		return Number(n || 0).toLocaleString('fa-IR');
	}

	function faId(n) {
		return String(n || '').replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; });
	}

	function toUnit(rial) {
		var v = (rial || 0) / (CUR.rial_per_unit || 1);
		return (CUR.rial_per_unit || 1) >= 1000 ? Math.round(v * 10) / 10 : Math.round(v);
	}

	function money(rial) {
		return Number(toUnit(rial)).toLocaleString('fa-IR', { maximumFractionDigits: 1 }) + ' ' + CUR.label;
	}

	function fareOf(costs) {
		var coupon = ((costs.discount && costs.discount.items) || []).some(function (item) { return item.key === 'coupon_discount'; });
		var start = coupon ? costs.base_cost : costs.raw_cost;
		if (start === null || start === undefined) {
			start = costs.total - ((costs.discount && costs.discount.total) || 0) - ((costs.additional && costs.additional.total) || 0);
		}
		return start;
	}

	function latin(value) {
		return String(value === null || value === undefined ? '' : value)
			.replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
			.replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); });
	}

	function num(value) {
		var n = parseInt(latin(value).replace(/[^\d]/g, ''), 10);
		return isNaN(n) ? 0 : n;
	}

	function faDate(iso, withTime) {
		if (!iso) {
			return '';
		}
		var opts = { year: 'numeric', month: '2-digit', day: '2-digit' };
		if (withTime) {
			opts.hour = '2-digit';
			opts.minute = '2-digit';
		}
		try {
			return new Intl.DateTimeFormat('fa-IR-u-ca-persian', opts).format(new Date(iso));
		} catch (e) {
			return iso;
		}
	}

	function $(selector, scope) {
		return (scope || root).querySelector(selector);
	}

	function $$(selector, scope) {
		return Array.prototype.slice.call((scope || root).querySelectorAll(selector));
	}

	function on(el, event, handler) {
		if (el) {
			el.addEventListener(event, handler);
		}
	}

	function go(route) {
		location.hash = '#/' + route.replace(/^#?\/?/, '');
	}

	function parcelHref(id) {
		return '#/parcel/' + id + '?from=' + encodeURIComponent(location.hash.replace(/^#\/?/, ''));
	}

	function rowOpen(href, selected) {
		var classes = (href ? 'is-link' : '') + (selected ? ' is-selected' : '');
		return '<tr' + (classes.trim() ? ' class="' + classes.trim() + '"' : '') + (href ? ' data-href="' + esc(href) + '"' : '') + '>';
	}

	function bindRowLinks(el) {
		$$('tr[data-href]', el).forEach(function (row) {
			on(row, 'click', function (e) {
				if (e.target.closest('input, button, a, label')) {
					return;
				}
				location.hash = row.dataset.href;
			});
		});
	}

	function openUrl(url) {
		return Bridge.open(url).catch(function (error) {
			if (Bridge.standalone) {
				window.open(url, '_blank', 'noopener');
				return;
			}
			toast(error.message, 'error');
		});
	}

	function copyText(value) {
		var done = navigator.clipboard && navigator.clipboard.writeText
			? navigator.clipboard.writeText(value)
			: Promise.reject(new Error('clipboard'));
		return done.catch(function () {
			var area = document.createElement('textarea');
			area.value = value;
			area.setAttribute('readonly', '');
			area.style.position = 'fixed';
			area.style.opacity = '0';
			document.body.appendChild(area);
			area.select();
			var ok = false;
			try {
				ok = document.execCommand('copy');
			} catch (e) {}
			area.remove();
			if (!ok) {
				throw new Error('copy');
			}
		});
	}

	function api(method, path, body, query) {
		return Backend.request(method, path, body, query).catch(function (error) {
			if (error.code === 'salamgate_token_expired') {
				tokenExpired();
				return new Promise(function () {});
			}
			throw error;
		});
	}

	function svg(size, body, extra) {
		return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + body + '</svg>';
	}

	var ICON = {
		next: svg(16, '<path d="M15 6l-6 6 6 6"/>', ' stroke-width="2"'),
		prev: svg(16, '<path d="M9 6l6 6-6 6"/>', ' stroke-width="2"'),
		print: svg(16, '<path d="M6 9V3h12v6M6 18H4a1 1 0 01-1-1v-6a2 2 0 012-2h14a2 2 0 012 2v6a1 1 0 01-1 1h-2"/><path d="M6 14h12v7H6z"/>'),
		plus: svg(16, '<path d="M12 5v14M5 12h14"/>', ' stroke-width="2"'),
		edit: svg(16, '<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
		calendar: svg(18, '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>', ' class="sg-date__icon"'),
		close: svg(20, '<path d="M6 6l12 12M18 6L6 18"/>', ' stroke-width="2"'),
		check: svg(14, '<path d="M5 12l5 5L20 7"/>', ' stroke-width="2.4"'),
		refresh: svg(18, '<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>'),
		box: '<img src="' + ASSETS + 'img/empty.svg" alt="">',
		logo: '<img src="' + ASSETS + 'img/salamhub-logo.svg" width="139" height="41" alt="سلام‌هاب">',
		external: svg(14, '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>'),
		copy: svg(12, '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>', ' stroke-width="2"'),
		orders: svg(22, '<path d="M4 7h16l-1.5 11.5a2 2 0 01-2 1.5h-9a2 2 0 01-2-1.5z"/><path d="M8.5 7a3.5 3.5 0 017 0"/>'),
		parcels: svg(22, '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'),
		send: svg(22, '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/>'),
		more: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
		settings: svg(20, '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>'),
		location: svg(20, '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
		logout: svg(20, '<path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l-5-5 5-5M5 12h11"/>')
	};

	function img(name, size, alt) {
		return '<img class="sg-icon" src="' + esc(ASSETS + 'img/' + name + '.svg') + '" width="' + size + '" height="' + size + '" alt="' + esc(alt || '') + '">';
	}

	function toast(message, type) {
		var box = document.querySelector('.sg-toasts');
		if (!box) {
			box = document.createElement('div');
			box.className = 'sg-toasts';
			document.body.appendChild(box);
		}
		var el = document.createElement('div');
		el.className = 'sg-toast' + (type ? ' sg-toast--' + type : '');
		el.textContent = message;
		box.appendChild(el);
		setTimeout(function () { el.remove(); }, type === 'error' ? 7000 : 4000);
	}

	function busy(button, isBusy, label) {
		if (!button) {
			return;
		}
		if (isBusy) {
			button.dataset.label = button.innerHTML;
			button.disabled = true;
			button.classList.add('is-busy');
			button.innerHTML = '<span class="sg-spinner"></span>' + (label ? ' ' + esc(label) : '');
		} else {
			button.disabled = false;
			button.classList.remove('is-busy');
			if (button.dataset.label) {
				button.innerHTML = button.dataset.label;
			}
		}
	}

	function modal(title, body, footer, opts) {
		opts = opts || {};
		var backdrop = document.createElement('div');
		backdrop.className = 'sg-modal-backdrop';
		backdrop.innerHTML = '<div class="sg-modal" role="dialog" aria-modal="true"></div>';
		var dialog = backdrop.firstChild;
		function render(nextTitle, nextBody, nextFooter) {
			dialog.innerHTML =
				'<header class="sg-modal__head"><h3 data-modal-title>' + esc(nextTitle) + '</h3>' +
				'<button type="button" class="sg-modal__close" data-close aria-label="بستن">' + ICON.close + '</button></header>' +
				'<div class="sg-modal__body">' + nextBody + '</div>' +
				(nextFooter ? '<footer class="sg-modal__foot" data-modal-foot>' + nextFooter + '</footer>' : '');
		}
		render(title, body, footer);
		document.body.appendChild(backdrop);
		function close() {
			backdrop.remove();
			document.removeEventListener('keydown', onKey);
			if (opts.onClose) {
				opts.onClose();
			}
		}
		function onKey(e) {
			if (e.key === 'Escape') {
				close();
			}
		}
		document.addEventListener('keydown', onKey);
		backdrop.addEventListener('click', function (e) {
			if (e.target === backdrop || e.target.closest('[data-close]')) {
				close();
			}
		});
		return { el: dialog, close: close, render: render };
	}

	function confirmModal(title, text, okLabel, danger) {
		return new Promise(function (resolve) {
			var done = false;
			var m = modal(title, '<p class="sg-text">' + esc(text) + '</p>',
				'<button class="sg-btn sg-btn--outline" data-close>انصراف</button>' +
				'<button class="sg-btn' + (danger ? ' sg-btn--danger' : '') + '" data-ok>' + esc(okLabel || 'تأیید') + '</button>',
				{ onClose: function () { if (!done) { resolve(false); } } }
			);
			on($('[data-ok]', m.el), 'click', function () {
				done = true;
				m.close();
				resolve(true);
			});
		});
	}

	function hint(html, type) {
		return '<div class="sg-hint' + (type ? ' sg-hint--' + type : '') + '">' + html + '</div>';
	}

	function originNotice() {
		return '<div class="sg-hint sg-hint--warning sg-origin">' +
			'<div><strong>هنوز مبدأ ارسال فعالی نداری.</strong> برای ارسال با سلام‌گیت، اول در سلام‌هاب یک مبدأ ارسال (آدرس و مرکز تحویل پستی) اضافه کن؛ بعد از فعال شدن، «به‌روزرسانی» رو بزن.</div>' +
			'<div class="sg-origin__actions"><a class="sg-btn sg-btn--sm" href="' + esc(CFG.SALAMHUB_SHOPS_URL) + '">' + ICON.external + ' افزودن مبدأ در سلام‌هاب</a>' +
			'<button type="button" class="sg-btn sg-btn--sm sg-btn--outline" data-reload-origins>' + ICON.refresh + ' به‌روزرسانی</button></div></div>';
	}

	document.addEventListener('click', function (e) {
		var button = e.target.closest && e.target.closest('[data-reload-origins]');
		if (!button) {
			return;
		}
		busy(button, true);
		loadBoot(true).then(function () {
			if (!activeShops().length) {
				toast('هنوز مبدأ فعالی پیدا نشد؛ ثبت مبدأ در سلام‌هاب ممکنه کمی طول بکشه.', 'error');
			}
			router();
		}).catch(function (error) {
			busy(button, false);
			toast(error.message, 'error');
		});
	});

	function header(title, opts) {
		opts = opts || {};
		var actions = (opts.actions || '') +
			(opts.back !== undefined ? '<a class="sg-btn sg-btn--outline sg-btn--sm" href="#/' + esc(opts.back) + '">' + ICON.prev + ' بازگشت</a>' : '');
		return '<div class="sg-page-head"><div class="sg-page-head__text"><h1>' + esc(title) + '</h1>' +
			(opts.description ? '<p>' + opts.description + '</p>' : '') + '</div>' +
			(actions ? '<div class="sg-page-head__actions">' + actions + '</div>' : '') + '</div>';
	}

	var NAV_ITEMS = [
		['', 'سفارش‌ها', 'orders'],
		['parcels', 'مرسوله‌ها', 'parcels'],
		['manual', 'ارسال دستی', 'send']
	];

	function appBar() {
		return '<header class="sg-appbar"><a class="sg-appbar__brand" href="#/">' + ICON.logo + '</a>' +
			'<span class="sg-appbar__divider" aria-hidden="true"></span>' +
			'<span class="sg-appbar__title">ارسال سفارش‌های دیجی‌کالا</span></header>';
	}

	function nav(active) {
		return appBar() + '<nav class="sg-tabbar" aria-label="بخش‌ها">' + NAV_ITEMS.map(function (item) {
			return '<a href="#/' + item[0] + '"' + (item[0] === active ? ' class="is-active" aria-current="page"' : '') + '>' + ICON[item[2]] + '<span>' + item[1] + '</span></a>';
		}).join('') +
			'<button type="button" data-more' + (active === 'more' ? ' class="is-active"' : '') + '>' + ICON.more + '<span>بیشتر</span></button></nav>';
	}

	function moreMenu() {
		var items = [
			['print', 'چاپ گروهی برچسب', 'data-menu-print'],
			['settings', 'تنظیمات ارسال', 'data-menu-go="settings"'],
			['location', 'مبدأهای ارسال در سلام‌هاب', 'data-menu-url="' + esc(CFG.SALAMHUB_SHOPS_URL) + '"'],
			['logout', 'خروج از حساب باسلام', 'data-menu-logout']
		];
		var m = modal('بیشتر', '<div class="sg-menu">' + items.map(function (item) {
			return '<button type="button" class="sg-menu__item' + (item[0] === 'logout' ? ' sg-menu__item--danger' : '') + '" ' + item[2] + '>' + ICON[item[0]] + '<span>' + item[1] + '</span></button>';
		}).join('') + '</div>');
		on($('[data-menu-print]', m.el), 'click', function () {
			m.close();
			printLabels([], null);
		});
		on($('[data-menu-go]', m.el), 'click', function (e) {
			m.close();
			go(e.currentTarget.dataset.menuGo);
		});
		on($('[data-menu-url]', m.el), 'click', function (e) {
			m.close();
			openUrl(e.currentTarget.dataset.menuUrl);
		});
		on($('[data-menu-logout]', m.el), 'click', function () {
			m.close();
			logout();
		});
	}

	document.addEventListener('click', function (e) {
		if (e.target.closest && e.target.closest('[data-more]')) {
			moreMenu();
		}
	});

	function logout() {
		confirmModal('خروج از حساب باسلام', 'بعد از خروج، تا ورود دوباره امکان ارسال نداری.', 'خروج', true).then(function (ok) {
			if (!ok) {
				return;
			}
			Bridge.logout().catch(function () {}).then(function () {
				state.boot = null;
				Backend.forgetAccount();
				views.connect(false);
			});
		});
	}

	function field(label, control, opts) {
		opts = opts || {};
		return '<div class="sg-field" data-field="' + esc(opts.name || '') + '">' +
			'<label class="sg-field__label"><span>' + esc(label) + (opts.required ? '<span class="sg-req">*</span>' : '') + '</span>' +
			(opts.aside ? '<span class="sg-field__hint">' + opts.aside + '</span>' : '') + '</label>' +
			control +
			(opts.hint !== undefined ? '<span class="sg-field__hint" data-hint>' + opts.hint + '</span>' : '') +
			'<span class="sg-field__error" hidden></span></div>';
	}

	function options(list, selected, placeholder) {
		return (placeholder ? '<option value="">' + esc(placeholder) + '</option>' : '') + list.map(function (item) {
			return '<option value="' + esc(item.id) + '"' + (String(item.id) === String(selected) ? ' selected' : '') + '>' + esc(item.title) + '</option>';
		}).join('');
	}

	function showErrors(error, scope) {
		$$('.sg-field.has-error', scope).forEach(function (el) {
			el.classList.remove('has-error');
			$('.sg-field__error', el).hidden = true;
		});
		var shown = false;
		(error.errors || []).forEach(function (item) {
			var path = String(item.location || '').replace(/^(body|path|query)\./, '');
			var target = null;
			while (path && !target) {
				target = $('[data-field="' + path + '"]', scope);
				path = path.indexOf('.') > -1 ? path.slice(0, path.lastIndexOf('.')) : '';
			}
			if (target) {
				target.classList.add('has-error');
				var msg = $('.sg-field__error', target);
				msg.textContent = item.message;
				msg.hidden = false;
				if (!shown) {
					target.scrollIntoView({ behavior: 'smooth', block: 'center' });
				}
				shown = true;
			}
		});
		toast(error.message, 'error');
	}

	function labelTables(scope) {
		$$('table.sg-table', scope).forEach(function (table) {
			var heads = $$('thead th', table).map(function (th) { return th.textContent.trim(); });
			$$('tbody tr', table).forEach(function (tr) {
				Array.prototype.forEach.call(tr.children, function (td, index) {
					if (heads[index] && !td.hasAttribute('data-label')) {
						td.setAttribute('data-label', heads[index]);
					}
				});
			});
		});
	}

	new MutationObserver(function () { labelTables(root); }).observe(root, { childList: true, subtree: true });

	function loadBoot(force) {
		if (state.boot && !force) {
			return Promise.resolve(state.boot);
		}
		return api('GET', '/bootstrap').then(function (data) {
			state.boot = data;
			(data.errors || []).forEach(function (message) { toast(message, 'error'); });
			return data;
		});
	}

	function loadLocations() {
		if (state.locations) {
			return Promise.resolve(state.locations);
		}
		return api('GET', '/locations').then(function (tree) {
			state.locations = tree;
			state.cityIndex = {};
			tree.forEach(function (province) {
				state.cityIndex[province.id] = { title: province.title, province: null };
				province.children.forEach(function (city) {
					state.cityIndex[city.id] = { title: city.title, province: province.title, provinceId: province.id };
				});
			});
			return tree;
		});
	}

	function cityLabel(city) {
		if (!city) {
			return '';
		}
		var parent = city.parent && city.parent.title ? city.parent.title : (state.cityIndex && state.cityIndex[city.id] ? state.cityIndex[city.id].province : '');
		return (parent ? parent + '، ' : '') + (city.title || (state.cityIndex && state.cityIndex[city.id] ? state.cityIndex[city.id].title : ''));
	}

	function receiverCity(receiver) {
		if (receiver.city) {
			return receiver.city;
		}
		return receiver.city_id ? { id: receiver.city_id } : null;
	}

	function activeShops() {
		return (state.boot.shops || []).filter(function (shop) {
			return shop.status && shop.status.id === 14;
		});
	}

	function shopAddress(shop) {
		if (!shop || !shop.address) {
			return '';
		}
		var a = shop.address;
		return [a.city ? cityLabel(a.city) : '', a.address || a.full_address || ''].filter(Boolean).join('، ');
	}

	function digikalaLabel() {
		return '<span class="sg-market">' + img('markets/digikala', 16) + '<span>دیجی‌کالا</span></span>';
	}

	function parcelStatus(status, providerStatus) {
		var post = providerStatus && providerStatus.title && (!status || providerStatus.title !== status.title)
			? '<span class="sg-status__post">پست: <span>' + esc(providerStatus.title) + '</span></span>'
			: '';
		return '<div class="sg-status">' + statusBadge(status) + post + '</div>';
	}

	function badge(tone, text, dot) {
		return '<span class="sg-badge' + (tone ? ' sg-badge--' + tone : '') + '">' + (dot ? '<span class="sg-badge__dot"></span>' : '') + text + '</span>';
	}

	function statusBadge(status) {
		if (!status) {
			return '';
		}
		var tone = {
			7: 'warning', 8: 'primary', 9: 'primary', 11: 'primary', 10: 'success', 12: 'error', 44: 'error'
		}[status.id] || '';
		return badge(tone, esc(status.title), true);
	}

	function isPaid(parcel) {
		return !!(parcel && parcel.status && parcel.status.id !== STATUS.NEW && parcel.status.id !== STATUS.DELETED);
	}

	var LABEL_TEMPLATES = [
		{ id: 'invoice_new', title: 'پیش‌فرض (بزرگ)', text: 'این رو همه مراکز پستی قبول می‌کنن.' },
		{ id: 'summary', title: 'بهینه (کوچک)', text: 'برای این اندازه، باید با مرکز پستی انتخابیت هماهنگ کنی.' },
		{ id: 'label_10x15', title: 'دستگاه لیبل‌زن', text: 'اگه دستگاه لیبل‌زن داری از این می‌تونی استفاده کنی.' }
	];

	function todayJalali(daysAgo) {
		try {
			var date = new Date(Date.now() - (daysAgo || 0) * 86400000);
			var parts = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
			var get = function (type) { return (parts.filter(function (p) { return p.type === type; })[0] || {}).value; };
			return get('year').replace(/\D/g, '') + '/' + get('month') + '/' + get('day');
		} catch (e) {
			return '';
		}
	}

	var JALALI_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

	function pad2(n) {
		return (n < 10 ? '0' : '') + n;
	}

	function parseJalali(text) {
		var p = latin(text || '').split(/[\/\-.]/).map(Number);
		return p.length === 3 && p[0] && p[1] && p[2] ? { y: p[0], m: p[1], d: p[2] } : null;
	}

	function jalaliMonthInfo(y, m) {
		var first = new Date(jalaliToIso(y + '/' + m + '/1') + 'T12:00:00');
		var next = new Date(jalaliToIso((m === 12 ? y + 1 : y) + '/' + (m === 12 ? 1 : m + 1) + '/1') + 'T12:00:00');
		return {
			days: Math.round((next - first) / 86400000),
			offset: (first.getDay() + 1) % 7
		};
	}

	function attachDatePicker(input) {
		var wrap = input.closest('.sg-date');
		var host = input.closest('.sg-label-dates') || wrap;
		var pop = null;
		var view = null;

		function close() {
			if (pop) {
				pop.remove();
				pop = null;
				document.removeEventListener('mousedown', outside, true);
			}
		}

		function outside(e) {
			if (!wrap.contains(e.target) && !(pop && pop.contains(e.target))) {
				close();
			}
		}

		function render() {
			var info = jalaliMonthInfo(view.y, view.m);
			var picked = parseJalali(input.value);
			var today = parseJalali(todayJalali());
			var cells = '';
			for (var i = 0; i < info.offset; i++) {
				cells += '<span></span>';
			}
			for (var d = 1; d <= info.days; d++) {
				var cls = picked && picked.y === view.y && picked.m === view.m && picked.d === d ? ' is-picked' : '';
				cls += today && today.y === view.y && today.m === view.m && today.d === d ? ' is-today' : '';
				cells += '<button type="button" class="sg-cal__day' + cls + '" data-day="' + d + '">' + fa(d) + '</button>';
			}
			pop.innerHTML =
				'<div class="sg-cal__head"><button type="button" class="sg-btn sg-btn--icon" data-step="-1" aria-label="ماه قبل">' + ICON.prev + '</button>' +
				'<strong>' + JALALI_MONTHS[view.m - 1] + ' ' + fa(view.y).replace(/٬/g, '') + '</strong>' +
				'<button type="button" class="sg-btn sg-btn--icon" data-step="1" aria-label="ماه بعد">' + ICON.next + '</button></div>' +
				'<div class="sg-cal__week">' + ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'].map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>' +
				'<div class="sg-cal__grid">' + cells + '</div>' +
				'<div class="sg-cal__foot"><button type="button" class="sg-btn sg-btn--ghost sg-btn--sm" data-today>امروز</button></div>';
		}

		function open() {
			if (pop) {
				return;
			}
			var current = parseJalali(input.value) || parseJalali(todayJalali());
			view = { y: current.y, m: current.m };
			pop = document.createElement('div');
			pop.className = 'sg-cal';
			host.appendChild(pop);
			render();
			pop.addEventListener('click', function (e) {
				var step = e.target.closest('[data-step]');
				var day = e.target.closest('[data-day]');
				if (step) {
					view.m += Number(step.dataset.step);
					if (view.m < 1) { view.m = 12; view.y -= 1; }
					if (view.m > 12) { view.m = 1; view.y += 1; }
					render();
				} else if (day) {
					input.value = view.y + '/' + pad2(view.m) + '/' + pad2(Number(day.dataset.day));
					input.dispatchEvent(new Event('change', { bubbles: true }));
					close();
				} else if (e.target.closest('[data-today]')) {
					input.value = todayJalali();
					input.dispatchEvent(new Event('change', { bubbles: true }));
					close();
				}
			});
			document.addEventListener('mousedown', outside, true);
		}

		input.setAttribute('autocomplete', 'off');
		on(input, 'focus', open);
		on(input, 'click', open);
		on(input, 'keydown', function (e) {
			if (e.key === 'Escape' || e.key === 'Tab') {
				close();
			}
		});
		var icon = wrap.querySelector('.sg-date__icon');
		if (icon) {
			icon.style.pointerEvents = 'auto';
			icon.style.cursor = 'pointer';
			icon.addEventListener('click', function () { input.focus(); open(); });
		}
	}

	var LABEL_CHOICE_KEY = 'salamgate_label';

	function labelChoice() {
		var saved = {};
		try {
			saved = JSON.parse(localStorage.getItem(LABEL_CHOICE_KEY) || '{}') || {};
		} catch (e) {}
		return {
			template: LABEL_TEMPLATES.some(function (t) { return t.id === saved.template; }) ? saved.template : 'invoice_new',
			with_products: !!saved.with_products
		};
	}

	function saveLabelChoice(choice) {
		try {
			localStorage.setItem(LABEL_CHOICE_KEY, JSON.stringify({ template: choice.template, with_products: !!choice.with_products }));
		} catch (e) {}
	}

	function labelSizes(template) {
		return LABEL_TEMPLATES.map(function (t) {
			return '<label class="sg-choice sg-choice--compact"><input type="radio" name="template" value="' + t.id + '"' + (t.id === template ? ' checked' : '') + '>' +
				'<span class="sg-choice__body"><span class="sg-choice__title">' + esc(t.title) + '</span><span class="sg-choice__text">' + esc(t.text) + '</span>' +
				(t.id === 'summary' ? '<span class="sg-choice__note">برای استفاده از این برچسب، قبلش با نقطهٔ مبادله‌ای که مرسوله‌ها رو تحویلش می‌دی هماهنگ کن تا موقع تحویل مشکلی پیش نیاد.</span>' : '') +
				'</span></label>';
		}).join('');
	}

	var LABEL_MARKETS = [
		['digikala', 'دیجی‌کالا'], ['basalam', 'باسلام'], ['snappshop', 'اسنپ‌شاپ'], ['mixin', 'میکسین'],
		['instagram', 'اینستاگرام'], ['telegram', 'تلگرام'], ['eitaa', 'ایتا'], ['bale', 'بله'],
		['website', 'وب‌سایت شخصی'], ['other', 'سایر']
	];

	function labelMarkets() {
		return '<div class="sg-multi" data-multi>' +
			'<button type="button" class="sg-input sg-multi__toggle" data-multi-toggle aria-haspopup="listbox" aria-expanded="false"><span data-multi-summary>دیجی‌کالا</span>' + svg(16, '<path d="M6 9l6 6 6-6"/>', ' stroke-width="2"') + '</button>' +
			'<div class="sg-multi__menu" role="listbox" aria-multiselectable="true" hidden>' + LABEL_MARKETS.map(function (market) {
				return '<label class="sg-check sg-multi__option"><input type="checkbox" name="market_names" value="' + market[0] + '"' + (market[0] === 'digikala' ? ' checked' : '') + '> ' + esc(market[1]) + '</label>';
			}).join('') + '</div></div>';
	}

	function bindMultiSelect(scope) {
		var box = $('[data-multi]', scope);
		if (!box) {
			return;
		}
		var toggle = $('[data-multi-toggle]', box);
		var menu = $('.sg-multi__menu', box);
		var summary = $('[data-multi-summary]', box);
		function render() {
			var names = $$('input:checked', menu).map(function (input) { return input.parentNode.textContent.trim(); });
			summary.textContent = !names.length ? 'انتخاب بستر فروش' : (names.length <= 2 ? names.join('، ') : fa(names.length) + ' بستر فروش');
			summary.classList.toggle('sg-multi__placeholder', !names.length);
		}
		function setOpen(open) {
			menu.hidden = !open;
			toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
		}
		on(toggle, 'click', function () { setOpen(menu.hidden); });
		$$('input', menu).forEach(function (input) { on(input, 'change', render); });
		on(scope, 'click', function (e) {
			if (!menu.hidden && !box.contains(e.target)) {
				setOpen(false);
			}
		});
		render();
	}

	function printLabels(parcelIds, button, scope) {
		parcelIds = (parcelIds || []).filter(Boolean);
		scope = scope || {};
		var byDate = !parcelIds.length;
		var saved = labelChoice();
		var template = saved.template;
		var today = todayJalali();

		var last = lastLabel();
		var title = byDate ? 'چاپ گروهی برچسب پستی' : (parcelIds.length > 1 ? 'چاپ برچسب پستی ' + fa(parcelIds.length) + ' مرسوله' : 'چاپ برچسب پستی');
		var m = modal(title,
			'<div class="sg-stack">' +
			(last
				? '<div class="sg-last-label"><div><div class="sg-last-label__title">آخرین برچسب ساخته‌شده</div><div class="sg-cell-sub">' + fa(last.count) + ' مرسوله · ' + fa(Math.max(1, Math.round((Date.now() - last.at) / 60000))) + ' دقیقه پیش</div></div>' +
					'<a class="sg-btn sg-btn--sm sg-btn--outline" href="' + esc(last.url) + '" target="_blank" rel="noopener" data-last-print>' + ICON.print + ' چاپ</a></div>'
				: '') +
			hint('تولید برچسب‌ها ممکنه چند دقیقه‌ای طول بکشه. بعد از ثبت درخواست، فایل قبلی حذف می‌شه.') +
			(byDate
				? '<div><h4 class="sg-label-h">فیلتر تاریخ</h4><div class="sg-grid sg-grid--pair sg-label-dates">' +
					field('از', '<div class="sg-date"><input class="sg-input sg-ltr" name="start" inputmode="numeric" placeholder="۱۴۰۵/۰۷/۰۱" value="' + esc(todayJalali(7)) + '">' + ICON.calendar + '</div>', { name: 'start_date' }) +
					field('تا', '<div class="sg-date"><input class="sg-input sg-ltr" name="end" inputmode="numeric" placeholder="۱۴۰۵/۰۷/۲۰" value="' + esc(today) + '">' + ICON.calendar + '</div>', { name: 'end_date' }) +
					'</div></div>' +
					'<div><h4 class="sg-label-h">بستر فروش</h4>' + labelMarkets() + '</div>'
				: '') +
			'<div><h4 class="sg-label-h">اندازه برچسب</h4><div class="sg-label-sizes">' + labelSizes(template) + '</div></div>' +
			'<label class="sg-check"><input type="checkbox" name="with_products"' + (saved.with_products ? ' checked' : '') + '> لیست محصولات هم روی برچسب چاپ بشه</label>' +
			'</div>',
			'<button class="sg-btn sg-btn--block" data-go>' + (byDate ? 'تولید برچسب گروهی جدید' : 'تولید برچسب') + '</button>'
		);

		$$('.sg-date input', m.el).forEach(attachDatePicker);
		bindMultiSelect(m.el);

		on($('[data-go]', m.el), 'click', function (e) {
			var body = {
				template: ($('input[name=template]:checked', m.el) || {}).value || 'invoice_new',
				with_products: $('input[name=with_products]', m.el).checked
			};
			if (byDate) {
				var start = jalaliToIso($('input[name=start]', m.el).value);
				var end = jalaliToIso($('input[name=end]', m.el).value);
				if (!start || !end) {
					showErrors({ message: 'تاریخ را به شکل ۱۴۰۵/۰۷/۲۰ وارد کن.', errors: [{ location: start ? 'end_date' : 'start_date', message: 'تاریخ نامعتبر است.' }] }, m.el);
					return;
				}
				if (start > end) {
					showErrors({ message: 'تاریخ شروع بعد از تاریخ پایان است.', errors: [{ location: 'start_date', message: 'بعد از تاریخ پایان است.' }] }, m.el);
					return;
				}
				body.market_names = $$('input[name=market_names]:checked', m.el).map(function (input) { return input.value; });
				if (!body.market_names.length) {
					showErrors({ message: 'حداقل یک بستر فروش رو انتخاب کن.', errors: [] }, m.el);
					return;
				}
				body.start_date = start + 'T00:00:00';
				body.end_date = end + 'T00:00:00';
			} else {
				body.parcel_ids = parcelIds;
			}
			saveLabelChoice(body);
			m.onPrinted = scope.onPrinted;
			requestLabel(body, e.currentTarget, m);
		});
		return Promise.resolve();
	}

	function requestLabel(body, button, m) {
		busy(button, true, 'در حال آماده‌سازی…');

		return api('POST', '/labels', body).then(function (request) {
			return labelProgress(request, m);
		}).catch(function (error) {
			return api('GET', '/labels/latest').then(function (last) {
				if (last && (last.status === 'requested' || last.status === 'in_progress')) {
					toast('یک درخواست برچسب در حال ساخته شدن است؛ پیشرفت همان را نشان می‌دهیم.', 'success');
					return labelProgress(last, m);
				}
				throw error;
			}).catch(function () {
				toast(error.message, 'error');
				busy(button, false);
				return false;
			});
		});
	}

	var LABEL_KEY = 'salamgate_last_label';

	function rememberLabel(req) {
		var life = Date.parse(req.expire_at) - Date.parse(req.completed_at || req.created_at);
		var until = Date.now() + Math.min(3600000, life > 0 ? life : 3600000);
		try {
			localStorage.setItem(LABEL_KEY, JSON.stringify({ url: req.url, count: req.parcel_count, at: Date.now(), until: until }));
		} catch (e) {}
	}

	function lastLabel() {
		try {
			var saved = JSON.parse(localStorage.getItem(LABEL_KEY) || 'null');
			return saved && saved.url && saved.until > Date.now() ? saved : null;
		} catch (e) {
			return null;
		}
	}

	function labelProgress(request, m) {
		var body = m.el;
		m.render('در حال آماده‌سازی برچسب‌ها',
			'<div class="sg-stack">' + hint('تا ساخته شدن فایل این پنجره رو باز بذار؛ وقتی ساخته شد دکمهٔ چاپ اینجا ظاهر می‌شه.') +
			'<p class="sg-text" data-progress-text>' + fa(request.parcel_count) + ' مرسوله در حال ساخت برچسب است.</p>' +
			'<div><div class="sg-progress"><div class="sg-progress__bar" data-bar></div></div>' +
			'<div class="sg-progress__meta"><span data-percent>۰٪</span><span data-eta></span></div></div></div>',
			'<div class="sg-modal__actions" data-actions><button class="sg-btn sg-btn--outline" data-close>بستن</button></div>');

		var bar = $('[data-bar]', body);
		var percentEl = $('[data-percent]', body);
		var etaEl = $('[data-eta]', body);
		var stopped = false;
		var startedAt = Date.now();
		var duration = 0;
		var elapsedAtStart = 0;
		var shown = 0;

		function estimate(req) {
			var created = Date.parse(req.created_at);
			var ready = Date.parse(req.estimated_ready_at);
			if (isNaN(created) || isNaN(ready) || ready <= created) {
				return;
			}
			duration = ready - created;
			if (!shown && req.status !== 'requested') {
				elapsedAtStart = Math.max(0, duration - (req.retry_after_seconds || 0) * 1000);
				startedAt = Date.now();
			}
		}

		function paint(percent, label) {
			shown = Math.max(shown, percent);
			bar.style.width = shown + '%';
			percentEl.textContent = fa(Math.floor(shown)) + '٪';
			if (label !== undefined) {
				etaEl.textContent = label;
			}
		}

		function tick() {
			if (stopped || !duration) {
				return;
			}
			var elapsed = Date.now() - startedAt + elapsedAtStart;
			var left = Math.max(0, Math.ceil((duration - elapsed) / 1000));
			paint(Math.min(95, (elapsed / duration) * 100), left ? 'حدود ' + fa(left > 60 ? Math.ceil(left / 60) : left) + (left > 60 ? ' دقیقه' : ' ثانیه') + ' مانده' : 'کمی بیشتر از تخمین طول کشید…');
		}

		estimate(request);
		var timer = setInterval(tick, 300);
		tick();

		var observer = new MutationObserver(function () {
			if (!document.body.contains(body)) {
				stopped = true;
				clearInterval(timer);
				observer.disconnect();
			}
		});
		observer.observe(document.body, { childList: true });

		return new Promise(function (resolve) {
			function poll(req) {
				if (stopped) {
					resolve(false);
					return;
				}
				if (req.status === 'completed' && req.url) {
					clearInterval(timer);
					rememberLabel(req);
					paint(100, 'تکمیل شد');
					bar.classList.add('is-done');
					$('[data-modal-title]', body).textContent = 'برچسب‌ها ساخته شد';
					$('.sg-hint', body).textContent = 'فایل تا یک ساعت نگه داشته می‌شه و از پنجرهٔ چاپ هم در دسترسه؛ درخواست جدید جایگزینش می‌کنه.';
					$('[data-progress-text]', body).textContent = 'برچسب ' + fa(req.parcel_count) + ' مرسوله ساخته شد.';
					$('[data-actions]', body).innerHTML =
						'<button class="sg-btn sg-btn--outline" data-close>بستن</button>' +
						'<a class="sg-btn" href="' + esc(req.url) + '" target="_blank" rel="noopener" data-printed>' + ICON.print + ' چاپ برچسب‌ها</a>';
					on($('[data-printed]', body), 'click', function () {
						if (m.onPrinted) {
							m.close();
							m.onPrinted();
						}
					});
					resolve('ready');
					return;
				}
				if (req.status === 'failed') {
					clearInterval(timer);
					bar.classList.add('is-failed');
					etaEl.textContent = '';
					$('[data-actions]', body).innerHTML = '<button class="sg-btn sg-btn--outline" data-close>بستن</button>';
					toast('ساخت برچسب ناموفق بود؛ دوباره تلاش کنید.', 'error');
					resolve(false);
					return;
				}
				estimate(req);
				var delay = Math.min(15, Math.max(2, req.retry_after_seconds || 5)) * 1000;
				setTimeout(function () {
					if (stopped) {
						resolve(false);
						return;
					}
					api('GET', '/labels/' + req.id).then(poll).catch(function () {
						poll(req);
					});
				}, delay);
			}
			poll(request);
		});
	}

	var views = {};

	function productsCell(titles) {
		titles = (titles || []).filter(Boolean);
		if (!titles.length) {
			return '<span class="sg-muted">—</span>';
		}
		return '<div class="sg-products" title="' + esc(titles.join('\n')) + '">' +
			'<span class="sg-products__first">' + esc(titles[0]) + '</span>' +
			(titles.length > 1 ? '<span class="sg-products__more">+' + fa(titles.length - 1) + ' کالا</span>' : '') +
			'</div>';
	}

	function trackCode(code) {
		code = String(code);
		var shown = code.length > 12 ? code.slice(-8) : code;
		shown = shown.replace(/(\d{4})(?=\d)/g, '$1 ');
		return '<button type="button" class="sg-track" data-copy-track="' + esc(code) + '" title="' + esc(code) + ' — برای کپی کلیک کن">' +
			'<span dir="ltr">' + (code.length > 12 ? '…' : '') + esc(shown) + '</span>' + ICON.copy + '</button>';
	}

	function trackingBox(code, forDigikala) {
		return '<div class="sg-tracking">' +
			'<div class="sg-tracking__label">کد رهگیری پست</div>' +
			'<div class="sg-tracking__row"><span class="sg-tracking__code" dir="ltr">' + esc(code) + '</span>' +
			'<button type="button" class="sg-btn sg-btn--sm sg-btn--outline" data-copy-track="' + esc(code) + '">' + ICON.copy + ' کپی</button></div>' +
			(forDigikala ? '<div class="sg-tracking__hint">این کد رو در پنل فروشندگی دیجی‌کالا، روی همین سفارش وارد کن. سلام‌گیت فعلاً چیزی در دیجی‌کالا ثبت نمی‌کنه.</div>' : '') +
			'</div>';
	}

	document.addEventListener('click', function (e) {
		var button = e.target.closest && e.target.closest('[data-copy-track]');
		if (button) {
			copyText(button.dataset.copyTrack).then(function () {
				toast('کد رهگیری کپی شد.', 'success');
			}).catch(function () {
				toast('کپی انجام نشد؛ کد رو دستی انتخاب کن.', 'error');
			});
			return;
		}
		var link = e.target.closest && e.target.closest('a[href]');
		if (link && /^https?:\/\//i.test(link.getAttribute('href'))) {
			e.preventDefault();
			openUrl(link.getAttribute('href'));
		}
	});

	views.connect = function (expiredSession) {
		var steps = ['با حساب باسلامت وارد شو؛ هزینهٔ ارسال از همین حساب پرداخت می‌شه.', 'سفارش‌های «ارسال توسط فروشنده» دیجی‌کالا اینجا فهرست می‌شن.', 'روش ارسال رو انتخاب کن، پرداخت کن و برچسب پستی بگیر.'];
		root.innerHTML =
			appBar() +
			'<div class="sg-connect">' +
			img('markets/digikala', 48) +
			'<h1>' + (expiredSession ? 'نشست ورودت تموم شده' : 'ارسال سفارش‌های دیجی‌کالا با سلام‌هاب') + '</h1>' +
			'<p>' + (expiredSession
				? 'نشست ورودت به باسلام تموم شده؛ یک بار دیگه وارد شو تا کار با پنل ادامه پیدا کنه.'
				: 'سفارش‌های دیجی‌کالا رو با تخفیف پست از همین پنل کناری ثبت کن، هزینه رو بپرداز و برچسب پستی و کد رهگیری بگیر.') + '</p>' +
			'<ol class="sg-steps">' + steps.map(function (t, i) {
				return '<li><span class="sg-steps__num">' + fa(i + 1) + '</span><span>' + t + '</span></li>';
			}).join('') + '</ol>' +
			'<button class="sg-btn sg-btn--brand sg-btn--lg sg-btn--block" data-connect>' + (expiredSession ? 'ورود دوباره با باسلام' : 'ورود با باسلام') + '</button>' +
			'<p class="sg-connect__note">با حساب باسلامی وارد شو که می‌خوای هزینهٔ ارسال ازش پرداخت بشه.</p>' +
			'</div>';
		on($('[data-connect]'), 'click', connect);
	};

	function tokenExpired() {
		state.boot = null;
		state.expired = true;
		Backend.forgetAccount();
		views.connect(true);
	}

	function connect(e) {
		var button = e && e.currentTarget;
		busy(button, true, 'در حال ورود…');
		Bridge.login().then(function () {
			state.expired = false;
			Backend.forgetAccount();
			toast('با حساب باسلام وارد شدی.', 'success');
			return loadBoot(true);
		}).then(function () {
			router();
		}).catch(function (error) {
			busy(button, false);
			toast(error.message, 'error');
		});
	}

	var DASH_TABS = {
		unpaid: { title: 'آماده پرداخت', status: [STATUS.NEW] },
		ready: { title: 'آماده تحویل', status: [STATUS.SUBMITTED] },
		done: { title: 'تکمیل‌شده', status: [STATUS.SHIPPED, STATUS.POSTMAN, STATUS.DELIVERED, STATUS.RETURNED] },
		cancelled: { title: 'باطل‌شده', status: [STATUS.DELETED] }
	};

	function shopWarning() {
		return activeShops().length ? '' : originNotice();
	}

	function statsRow() {
		var stats = state.boot.stats;
		if (!stats) {
			return '';
		}
		return '<div class="sg-stats">' +
			stat('stat-a', money(stats.total_profit), 'سودی که با سلام‌گیت کردی') +
			stat('stat-c', money(stats.avg_shipping_cost), 'میانگین هزینهٔ ارسال') +
			stat('stat-b', fa(stats.order_count) + ' سفارش', 'با سلام‌گیت فرستادی') +
			'</div>';
	}

	function stat(icon, value, label) {
		return '<div class="sg-stat">' + img(icon, 28) + '<div class="sg-stat__body"><div class="sg-stat__value">' + esc(value) + '</div><div class="sg-stat__label">' + esc(label) + '</div></div></div>';
	}

	views.parcels = function (route) {
		var tab = DASH_TABS[route.query.tab] ? route.query.tab : 'ready';
		var selectable = tab !== 'unpaid';

		root.innerHTML =
			nav('parcels') +
			header('مرسوله‌ها', { description: 'مرسوله‌هایی که برای سفارش‌های دیجی‌کالا با سلام‌گیت ساختی.' }) +
			shopWarning() +
			statsRow() +
			'<div class="sg-segments" role="tablist">' + Object.keys(DASH_TABS).map(function (key) {
				return '<button type="button" role="tab" data-tab="' + key + '"' + (key === tab ? ' class="is-active" aria-selected="true"' : '') + '>' + DASH_TABS[key].title + '</button>';
			}).join('') + '</div>' +
			'<section class="sg-card sg-card--pad">' +
			(selectable ? '<div class="sg-toolbar"><button class="sg-btn sg-btn--outline sg-btn--sm" data-bulk-print>' + ICON.print + ' چاپ گروهی برچسب</button></div>' : '') +
			'<div data-list>' + loading() + '</div>' +
			'</section>';

		$$('[data-tab]').forEach(function (button) {
			on(button, 'click', function () {
				go('parcels?tab=' + button.dataset.tab);
			});
		});

		var list = new ParcelList($('[data-list]'), {
			status: DASH_TABS[tab].status,
			selectable: selectable,
			onSelect: function (ids) {
				var button = $('[data-bulk-print]');
				if (button) {
					button.innerHTML = ICON.print + ' چاپ گروهی برچسب' + (ids.length ? ' (' + fa(ids.length) + ')' : '');
				}
			}
		});
		on($('[data-bulk-print]'), 'click', function (e) {
			printLabels(list.selected(), e.currentTarget);
		});
		loadLocations().catch(function () {}).then(function () { list.load(); });
	};

	function loading(label) {
		return '<div class="sg-loading"><span class="sg-spinner"></span>' + esc(label || 'در حال دریافت…') + '</div>';
	}

	function empty(title, text, actions) {
		return '<div class="sg-empty">' + ICON.box + '<p class="sg-empty__title">' + esc(title) + '</p>' +
			(text ? '<div class="sg-empty__text">' + text + '</div>' : '') +
			(actions ? '<div class="sg-empty__actions">' + actions + '</div>' : '') + '</div>';
	}

	function boxCell(box) {
		if (!box || !box.id) {
			return '<span class="sg-muted">—</span>';
		}
		var title = String(box.title || '');
		return '<span title="' + esc(title) + '">' + esc(title.replace(/\s*\(.*\)\s*$/, '') || title) + '</span>';
	}

	function ParcelList(el, opts) {
		this.el = el;
		this.opts = opts;
		this.rows = [];
		this.cursor = null;
		this.picked = {};
	}

	ParcelList.prototype.selected = function () {
		var picked = this.picked;
		return Object.keys(picked).filter(function (id) { return picked[id]; }).map(Number);
	};

	ParcelList.prototype.load = function (more) {
		var self = this;
		var query = { status: this.opts.status, per_page: 20 };
		if (more && this.cursor) {
			query.cursor = this.cursor;
		}
		return api('GET', '/parcels', null, query).then(function (result) {
			self.rows = more ? self.rows.concat(result.data || []) : (result.data || []);
			self.cursor = result.next_cursor || null;
			self.render();
		}).catch(function (error) {
			self.el.innerHTML = hint(esc(error.message), 'error');
		});
	};

	ParcelList.prototype.render = function () {
		var self = this;
		var selectable = this.opts.selectable;
		if (!this.rows.length) {
			this.el.innerHTML = empty('مرسوله‌ای اینجا نیست',
				'سفارش‌های دیجی‌کالا رو از بخش «سفارش‌ها» بفرست.<br>سفارشی که در فهرست نیست رو از «ارسال دستی» ثبت کن.',
				'<a class="sg-btn" href="#/">سفارش‌های دیجی‌کالا</a><a class="sg-btn sg-btn--outline" href="#/manual">ارسال دستی</a>');
			return;
		}
		var printable = this.rows.filter(isPaid);
		var allPicked = printable.length > 0 && printable.every(function (parcel) { return self.picked[parcel.id]; });

		this.el.innerHTML =
			'<div class="sg-table-wrap"><table class="sg-table"><thead><tr>' +
			(selectable ? '<th class="sg-col-check"><input type="checkbox" data-all aria-label="انتخاب همه"' + (allPicked ? ' checked' : '') + (printable.length ? '' : ' disabled') + '></th>' : '') +
			'<th>مرسوله</th><th>گیرنده</th><th>محصولات</th><th>تاریخ</th><th>روش ارسال</th><th>بسته‌بندی</th><th>وضعیت</th><th class="sg-col-actions"></th>' +
			'</tr></thead><tbody>' +
			this.rows.map(function (parcel) {
				var receiver = (parcel.shipping_info && parcel.shipping_info.receiver) || {};
				var method = parcel.shipping_info && parcel.shipping_info.method ? parcel.shipping_info.method.title : '';
				var paid = isPaid(parcel);
				var items = (parcel.items || []).map(function (item) { return item.title + (item.quantity > 1 ? ' ×' + fa(item.quantity) : ''); });
				return '<tr class="is-link' + (self.picked[parcel.id] ? ' is-selected' : '') + '" data-id="' + parcel.id + '">' +
					(selectable ? '<td class="sg-col-check"><input type="checkbox" aria-label="انتخاب" data-pick="' + parcel.id + '"' + (self.picked[parcel.id] ? ' checked' : '') + (paid ? '' : ' disabled') + '></td>' : '') +
					'<td><div class="sg-cell-main">#' + esc(faId(parcel.id)) + '</div>' + (parcel.digikala && parcel.digikala.order_id ? '<div class="sg-cell-sub">سفارش دیجی‌کالا ' + esc(faId(parcel.digikala.order_id)) + '</div>' : '') + '</td>' +
					'<td><div class="sg-cell-main">' + esc(receiver.full_name || '—') + '</div><div class="sg-cell-sub">' + esc(cityLabel(receiverCity(receiver))) + '</div></td>' +
					'<td>' + productsCell(items) + '</td>' +
					'<td class="sg-nowrap">' + faDate(parcel.created_at) + '</td>' +
					'<td><div>' + esc(method || '—') + '</div>' + (parcel.tracking_code ? trackCode(parcel.tracking_code) : '') + '</td>' +
					'<td>' + boxCell(parcel.box_type) + '</td>' +
					'<td>' + parcelStatus(parcel.status, parcel.provider_status) + '</td>' +
					'<td class="sg-col-actions"><div class="sg-row-actions">' +
					(parcel.status && parcel.status.id === STATUS.NEW
						? '<a class="sg-btn sg-btn--sm" href="#/pay/' + parcel.id + '" data-stop>پرداخت</a>'
						: (paid ? '<button type="button" class="sg-btn sg-btn--icon" title="چاپ برچسب" aria-label="چاپ برچسب" data-print="' + parcel.id + '">' + ICON.print + '</button>' : '')) +
					'<a class="sg-btn sg-btn--sm sg-btn--ghost" href="' + esc(parcelHref(parcel.id)) + '" data-stop>جزئیات</a>' +
					'</div></td></tr>';
			}).join('') +
			'</tbody></table></div>' +
			(this.cursor ? '<div class="sg-more"><button class="sg-btn sg-btn--ghost" data-more>نمایش بیشتر</button></div>' : '');

		$$('tr[data-id]', this.el).forEach(function (row) {
			on(row, 'click', function (e) {
				if (e.target.closest('input, button, a[data-stop]')) {
					return;
				}
				location.hash = parcelHref(row.dataset.id);
			});
		});
		$$('[data-print]', this.el).forEach(function (button) {
			on(button, 'click', function () { printLabels([Number(button.dataset.print)], button); });
		});
		$$('[data-pick]', this.el).forEach(function (input) {
			on(input, 'change', function () {
				self.picked[input.dataset.pick] = input.checked;
				input.closest('tr').classList.toggle('is-selected', input.checked);
				self.opts.onSelect && self.opts.onSelect(self.selected());
			});
		});
		on($('[data-all]', this.el), 'change', function (e) {
			$$('[data-pick]:not(:disabled)', self.el).forEach(function (input) {
				input.checked = e.target.checked;
				self.picked[input.dataset.pick] = e.target.checked;
				input.closest('tr').classList.toggle('is-selected', e.target.checked);
			});
			self.opts.onSelect && self.opts.onSelect(self.selected());
		});
		on($('[data-more]', this.el), 'click', function (e) {
			busy(e.currentTarget, true);
			self.load(true);
		});
	};

	var DK_FILTERS = [{ id: 'to_ship', title: 'نیازمند ارسال' }]
		.concat(DK.STATUSES)
		.concat([{ id: 'all', title: 'همهٔ وضعیت‌ها' }]);

	function dkStatusesOf(filter) {
		if (filter === 'all') {
			return [''];
		}
		if (filter === 'to_ship') {
			return DK.TO_SHIP.slice();
		}
		return [filter];
	}

	function dkStatusBadge(order) {
		if (order.is_cancelled) {
			return badge('error', 'لغو شده');
		}
		var known = DK.STATUSES.filter(function (s) { return s.id === order.status.text; })[0];
		var title = order.status.text_fa || (known ? known.title : order.status.text);
		if (!title) {
			return '';
		}
		var tone = { pending: 'warning', processing: 'primary', rejected: 'error', delayed_drop_off: 'error', processed: 'success', awaited_drop_off: 'primary' }[order.status.text] || '';
		return badge(tone, esc(title));
	}

	function dkKey(order) {
		return String(DK.numericId(order.shipment_id) || DK.numericId(order.order_id) || order.shipment_id);
	}

	views.orders = function (route) {
		var filter = DK_FILTERS.some(function (f) { return f.id === route.query.status; }) ? route.query.status : 'to_ship';
		var statuses = dkStatusesOf(filter);
		var pages = {};
		var rows = [];
		var picked = {};

		root.innerHTML =
			nav('') +
			header('سفارش‌های دیجی‌کالا', {
				description: 'سفارش‌های «ارسال توسط فروشنده» از پنل فروشندگی دیجی‌کالا خونده می‌شن.',
				actions: '<button type="button" class="sg-btn sg-btn--icon" data-refresh title="به‌روزرسانی" aria-label="به‌روزرسانی">' + ICON.refresh + '</button>'
			}) +
			shopWarning() +
			'<section class="sg-card sg-card--pad">' +
			'<div class="sg-toolbar"><select class="sg-input sg-input--sm sg-toolbar__grow" data-status aria-label="وضعیت سفارش">' +
			options(DK_FILTERS, filter) + '</select>' +
			'<button class="sg-btn sg-btn--sm" data-bulk disabled>ارسال گروهی با سلام‌گیت</button></div>' +
			'<div data-list>' + loading('در حال دریافت سفارش‌ها از دیجی‌کالا…') + '</div></section>';

		on($('[data-status]'), 'change', function (e) { go('?status=' + e.target.value); });
		on($('[data-refresh]'), 'click', function () { router(); });

		var list = $('[data-list]');

		function hasMore() {
			return statuses.some(function (status) { return pages[status] && pages[status].page < pages[status].total_pages; });
		}

		function load(more) {
			var targets = statuses.filter(function (status) {
				return !more || (pages[status] && pages[status].page < pages[status].total_pages);
			});
			return Promise.all(targets.map(function (status) {
				var page = more ? pages[status].page + 1 : 1;
				return api('GET', '/digikala/orders', null, { status: status, page: page }).then(function (result) {
					pages[status] = { page: result.pager.page || page, total_pages: result.pager.total_pages || 1 };
					return result.data || [];
				});
			})).then(function (lists) {
				var seen = {};
				var merged = more ? rows.slice() : [];
				lists.forEach(function (list) { merged = merged.concat(list); });
				rows = merged.filter(function (row) {
					var key = dkKey(row.order);
					if (seen[key]) {
						return false;
					}
					seen[key] = true;
					return true;
				});
				rows.sort(function (a, b) {
					var left = latin(a.order.order_date);
					var right = latin(b.order.order_date);
					return left < right ? 1 : (left > right ? -1 : 0);
				});
				rows.forEach(function (row) { state.dkRows[dkKey(row.order)] = row; });
				render();
			}).catch(function (error) {
				if (error.code === 'digikala_logged_out') {
					list.innerHTML = digikalaLoginCard();
					on($('[data-dk-login]', list), 'click', function () {
						Bridge.openDigikalaLogin().catch(function (err) { toast(err.message, 'error'); });
					});
					on($('[data-dk-retry]', list), 'click', function () { router(); });
					return;
				}
				if (error.code === 'salamgate_token_expired') {
					return;
				}
				list.innerHTML = '<div class="sg-stack">' + hint(esc(error.message), 'error') + '<div><button class="sg-btn sg-btn--outline" data-dk-retry>تلاش دوباره</button></div></div>';
				on($('[data-dk-retry]', list), 'click', function () { router(); });
			});
		}

		function sentOutside(row) {
			return !row.parcel && !!row.order.tracking_code;
		}

		function sendable(row) {
			return !row.order.is_cancelled && !isPaid(row.parcel) && !sentOutside(row);
		}

		function pickedIds() {
			return Object.keys(picked).filter(function (id) { return picked[id]; });
		}

		function updateBulk() {
			var count = pickedIds().length;
			var button = $('[data-bulk]');
			button.disabled = !count;
			button.textContent = 'ارسال گروهی با سلام‌گیت' + (count ? ' (' + fa(count) + ')' : '');
		}

		function render() {
			if (!rows.length) {
				list.innerHTML = empty('سفارشی برای نمایش نیست',
					filter === 'to_ship' ? 'سفارش «ارسال توسط فروشنده»ای که منتظر ارسال باشه نداری.' : 'سفارشی با این وضعیت در دیجی‌کالا پیدا نشد.',
					'<a class="sg-btn sg-btn--outline" href="#/manual">ارسال دستی</a>');
				return;
			}
			var selectableKeys = rows.filter(sendable).map(function (row) { return dkKey(row.order); });
			var allPicked = selectableKeys.length > 0 && selectableKeys.every(function (key) { return picked[key]; });
			list.innerHTML = '<div class="sg-table-wrap"><table class="sg-table sg-table--orders"><thead><tr>' +
				'<th class="sg-col-check"><input type="checkbox" data-all aria-label="انتخاب همه"' + (allPicked ? ' checked' : '') + (selectableKeys.length ? '' : ' disabled') + '></th>' +
				'<th>سفارش</th><th>گیرنده</th><th>محصولات</th><th>مهلت ارسال</th><th>وضعیت</th><th class="sg-col-actions"></th></tr></thead><tbody>' +
				rows.map(function (row) {
					var order = row.order;
					var parcel = row.parcel;
					var key = dkKey(order);
					var items = order.variants.filter(function (v) { return !v.cancelled; }).map(function (v) {
						return DK.variantTitle(v) + (v.count > 1 ? ' ×' + fa(v.count) : '');
					});
					var action;
					var sg;
					var sendHref = '#/send/digikala/' + encodeURIComponent(order.shipment_id);
					if (isPaid(parcel)) {
						action = '<button type="button" class="sg-btn sg-btn--icon" title="چاپ برچسب" aria-label="چاپ برچسب" data-print="' + parcel.id + '">' + ICON.print + '</button>' +
							'<a class="sg-btn sg-btn--sm sg-btn--ghost" href="' + esc(parcelHref(parcel.id)) + '">جزئیات</a>';
						sg = parcelStatus(parcel.status, parcel.provider_status) +
							(parcel.tracking_code ? trackCode(parcel.tracking_code) + '<div class="sg-cell-sub">کد رو در پنل دیجی‌کالا وارد کن</div>' : '');
					} else if (parcel && parcel.status && parcel.status.id === STATUS.NEW) {
						action = '<a class="sg-btn sg-btn--sm" href="' + sendHref + '">ادامهٔ پرداخت</a>';
						sg = dkStatusBadge(order) + '<div class="sg-status__post">سلام‌گیت: <span>در انتظار پرداخت</span></div>';
					} else if (order.is_cancelled) {
						action = '';
						sg = dkStatusBadge(order);
					} else if (sentOutside(row)) {
						action = '<span class="sg-cell-sub">ارسال خارج از سلام‌گیت</span>';
						sg = dkStatusBadge(order) + trackCode(order.tracking_code);
					} else {
						action = '<a class="sg-btn sg-btn--sm" href="' + sendHref + '">ارسال با سلام‌گیت</a>';
						sg = dkStatusBadge(order) + (parcel && parcel.status && parcel.status.id === STATUS.DELETED
							? '<div class="sg-status__post">سلام‌گیت: <span>' + esc(parcel.status.title) + '</span></div>'
							: '');
					}
					var city = [order.address.state, order.address.city].filter(Boolean).join('، ');
					return rowOpen(isPaid(parcel) ? parcelHref(parcel.id) : null, picked[key]) +
						'<td class="sg-col-check"><input type="checkbox" aria-label="انتخاب" data-pick="' + esc(key) + '"' + (sendable(row) ? '' : ' disabled') + (picked[key] ? ' checked' : '') + '></td>' +
						'<td><div class="sg-cell-main">' + esc(faId(order.order_id)) + '</div><div class="sg-cell-sub">' + esc(faId(order.order_date)) + '</div></td>' +
						'<td><div class="sg-cell-main">' + esc(order.customer_name || '—') + '</div><div class="sg-cell-sub">' + esc(city) + '</div></td>' +
						'<td>' + productsCell(items) + '</td>' +
						'<td class="sg-nowrap">' + esc(faId(order.promise_date || order.post_promise_date) || '—') + '</td>' +
						'<td><div class="sg-status">' + sg + '</div></td>' +
						'<td class="sg-col-actions"><div class="sg-row-actions">' + action + '</div></td></tr>';
				}).join('') + '</tbody></table></div>' +
				(hasMore() ? '<div class="sg-more"><button class="sg-btn sg-btn--ghost" data-more>نمایش بیشتر</button></div>' : '');

			$$('[data-print]', list).forEach(function (button) {
				on(button, 'click', function () { printLabels([Number(button.dataset.print)], button); });
			});
			bindRowLinks(list);
			$$('[data-pick]', list).forEach(function (input) {
				on(input, 'change', function () {
					picked[input.dataset.pick] = input.checked;
					input.closest('tr').classList.toggle('is-selected', input.checked);
					updateBulk();
				});
			});
			on($('[data-all]', list), 'change', function (e) {
				$$('[data-pick]:not(:disabled)', list).forEach(function (input) {
					input.checked = e.target.checked;
					picked[input.dataset.pick] = e.target.checked;
					input.closest('tr').classList.toggle('is-selected', e.target.checked);
				});
				updateBulk();
			});
			on($('[data-more]', list), 'click', function (e) {
				busy(e.currentTarget, true);
				load(true);
			});
			updateBulk();
		}

		on($('[data-bulk]'), 'click', function () {
			var ids = pickedIds().map(function (key) {
				var row = state.dkRows[key];
				return row ? row.order.shipment_id : key;
			});
			go('bulk?digikala=' + ids.map(encodeURIComponent).join(','));
		});

		loadLocations().catch(function () {}).then(function () { load(false); });
	};

	function digikalaLoginCard() {
		return '<div class="sg-empty">' + img('markets/digikala', 48, 'دیجی‌کالا') +
			'<p class="sg-empty__title">برای خواندن سفارش‌ها وارد پنل فروشندگی دیجی‌کالا شو</p>' +
			'<div class="sg-empty__text">سفارش‌ها مستقیم از پنل فروشندگی دیجی‌کالا خونده می‌شن. توی یک تب جدید وارد پنل شو و بعد «تلاش دوباره» رو بزن.</div>' +
			'<div class="sg-empty__actions"><button class="sg-btn" data-dk-login>ورود به پنل دیجی‌کالا</button><button class="sg-btn sg-btn--outline" data-dk-retry>تلاش دوباره</button></div></div>';
	}

	views.send = function (route) {
		var source = route.path[1];
		var id = route.path[2] ? decodeURIComponent(route.path[2]) : '';
		var navKey = source === 'digikala' ? '' : (source === 'parcel' ? 'parcels' : 'manual');
		root.innerHTML = nav(navKey) + loading('در حال آماده‌سازی…');

		var draftPromise;
		var context = {};
		if (source === 'digikala' && id) {
			draftPromise = api('GET', '/drafts/digikala/' + id).then(function (data) {
				context.digikala = data.order;
				if (isPaid(data.parcel)) {
					var paid = new Error('این سفارش قبلاً با سلام‌گیت ثبت و پرداخت شده است.');
					paid.parcelId = data.parcel.id;
					throw paid;
				}
				if (data.parcel && data.parcel.status && data.parcel.status.id === STATUS.NEW) {
					var existing = parcelToDraft(data.parcel);
					existing.source = 'digikala';
					existing.digikala = data.draft.digikala;
					existing.external_id = data.draft.external_id;
					existing.items.forEach(function (item, index) {
						var fresh = data.draft.items.filter(function (candidate) { return candidate.external_id && candidate.external_id === item.external_id; })[0] || data.draft.items[index];
						if (!item.image_url && fresh) {
							item.image_url = fresh.image_url;
						}
					});
					context.missing = missingFields(existing);
					return existing;
				}
				context.missing = missingFields(data.draft);
				return data.draft;
			});
		} else if (source === 'parcel' && id) {
			context.editing = true;
			draftPromise = api('GET', '/parcels/' + id).then(function (parcel) {
				if (!parcel.status || parcel.status.id !== STATUS.NEW) {
					throw new Error('هزینهٔ ارسال این مرسوله پرداخت شده و دیگه قابل ویرایش نیست.');
				}
				return parcelToDraft(parcel);
			});
		} else {
			draftPromise = Promise.resolve(emptyDraft());
		}

		Promise.all([draftPromise, loadLocations()]).then(function (results) {
			renderSendForm(results[0], context, navKey);
		}).catch(function (error) {
			root.innerHTML = nav(navKey) + header('ارسال با سلام‌گیت', { back: navKey }) +
				hint(esc(error.message) + (error.parcelId ? '<div class="sg-hint__actions"><a class="sg-btn sg-btn--sm" href="#/parcel/' + error.parcelId + '">جزئیات مرسوله</a></div>' : ''), error.parcelId ? 'success' : 'error');
		});
	};

	function missingFields(draft) {
		var r = draft.receiver || {};
		var missing = [];
		if (!String(r.name || '').trim()) { missing.push('receiver.name'); }
		if (!/^09\d{9}$/.test(latin(r.mobile || ''))) { missing.push('receiver.mobile'); }
		if (!r.province_id) { missing.push('receiver.province_id'); }
		if (!r.city_id) { missing.push('receiver.city_id'); }
		if (!String(r.address || '').trim()) { missing.push('receiver.address'); }
		if (!/^\d{10}$/.test(latin(r.postal_code || ''))) { missing.push('receiver.postal_code'); }
		if (!draft.parcel.weight) { missing.push('parcel.weight'); }
		if (!draft.packaging.box_type_id) { missing.push('packaging.box_type_id'); }
		if (!draft.parcel.value) { missing.push('parcel.value'); }
		return missing;
	}

	function parcelToDraft(parcel) {
		var receiver = (parcel.shipping_info && parcel.shipping_info.receiver) || {};
		var box = parcel.box_type ? parcel.box_type.id : 0;
		var cityId = receiver.city ? receiver.city.id : (receiver.city_id || 0);
		return {
			id: parcel.id,
			external_id: parcel.external_id || null,
			digikala: parcel.digikala || null,
			market: 'digikala',
			receiver: {
				name: receiver.full_name || '',
				mobile: receiver.phone || '',
				address: receiver.address || '',
				postal_code: receiver.postal_code || '',
				province_id: receiver.city && receiver.city.parent ? receiver.city.parent.id : (state.cityIndex && state.cityIndex[cityId] ? state.cityIndex[cityId].provinceId : 0),
				city_id: cityId,
				latitude: receiver.latitude || null,
				longitude: receiver.longitude || null
			},
			parcel: {
				weight: parcel.weight || 0,
				value: parcel.value || 0,
				is_liquid: !!parcel.is_liquid,
				is_fragile: !!parcel.is_fragile,
				non_standard: !!parcel.non_standard,
				provider_shop_id: parcel.shop_id || 0,
				category_id: parcel.category ? parcel.category.id : null
			},
			packaging: {
				box_type_id: box,
				dimensions: box === LARGE_BOX ? parcel.dimensions : null
			},
			items: (parcel.items || []).map(function (item) {
				return {
					title: item.title,
					price: item.price,
					quantity: item.quantity,
					net_weight: item.net_weight,
					packaged_weight: item.packaged_weight,
					sku: item.sku,
					external_id: item.external_id,
					image_url: item.image
				};
			})
		};
	}

	function emptyDraft() {
		var s = state.boot.settings;
		return {
			source: 'manual',
			market: 'digikala',
			external_id: null,
			receiver: { name: '', mobile: '', address: '', postal_code: '', province_id: 0, city_id: 0, latitude: null, longitude: null },
			parcel: {
				weight: s.default_weight || 0,
				value: 0,
				is_liquid: false,
				is_fragile: false,
				non_standard: false,
				provider_shop_id: s.default_shop_id || 0,
				category_id: s.default_category_id || null
			},
			packaging: { box_type_id: s.default_box_type_id || 0, dimensions: null },
			items: []
		};
	}

	function renderSendForm(draft, context, navKey) {
		var boot = state.boot;
		var shops = activeShops();
		var isDigikala = draft.source === 'digikala';
		var oversized = Number(draft.packaging.box_type_id) === LARGE_BOX;
		var dims = draft.packaging.dimensions || {};
		var defaultCategory = (boot.categories || []).filter(function (c) { return c.is_default; })[0];
		var orderId = draft.digikala && draft.digikala.order_id;

		if (!draft.parcel.provider_shop_id && shops.length) {
			draft.parcel.provider_shop_id = shops[0].id;
		}
		if (!draft.parcel.category_id && defaultCategory) {
			draft.parcel.category_id = defaultCategory.id;
		}
		if (!draft.receiver.province_id && draft.receiver.city_id && state.cityIndex[draft.receiver.city_id]) {
			draft.receiver.province_id = state.cityIndex[draft.receiver.city_id].provinceId;
		}

		var title = isDigikala
			? 'ارسال سفارش دیجی‌کالا' + (orderId ? ' ' + faId(orderId) : '')
			: (context.editing ? 'ویرایش مرسوله ' + faId(draft.id) : 'ارسال دستی');
		var back = isDigikala ? '' : 'parcels';
		var missing = context.missing || [];
		var externalField = isDigikala ? '' : (draft.id
			? (draft.external_id ? '<div class="sg-kv"><dt>شناسهٔ مرسوله در دیجی‌کالا</dt><dd dir="ltr">' + esc(draft.external_id) + '</dd></div>' : '')
			: '');

		root.innerHTML =
			nav(navKey) +
			header(title, {
				back: back,
				description: isDigikala ? 'اطلاعات گیرنده از دیجی‌کالا پر شده؛ وزن و بسته‌بندی رو کامل کن.' : (context.editing ? '' : 'برای سفارشی که در فهرست دیجی‌کالا نیست، اطلاعات گیرنده و مرسوله رو خودت وارد کن.')
			}) +
			(shops.length ? '' : originNotice()) +
			(isDigikala && missing.length ? hint('فیلدهای <strong>نارنجی</strong> از دیجی‌کالا نیومد؛ کاملشون کن و کارتن رو انتخاب کن.', 'warning') : '') +
			'<form class="sg-form-grid" novalidate>' +
			'<section class="sg-card sg-card--pad"><div class="sg-stack sg-stack--lg">' +
			(isDigikala ? '<div class="sg-form-market">' + digikalaLabel() + (orderId ? '<span class="sg-cell-sub">سفارش ' + esc(faId(orderId)) + '</span>' : '') + '</div>' : externalField) +

			'<h3 class="sg-section-title">گیرنده</h3>' +
			'<div class="sg-grid sg-grid--2">' +
			field('نام و نام خانوادگی گیرنده', '<input class="sg-input" name="receiver.name" autocomplete="off" value="' + esc(draft.receiver.name) + '">', { required: true, name: 'receiver.name' }) +
			field('شماره موبایل', '<input class="sg-input sg-ltr" name="receiver.mobile" inputmode="tel" placeholder="09xxxxxxxxx" value="' + esc(draft.receiver.mobile) + '">', { required: true, name: 'receiver.mobile' }) +
			'</div>' +
			'<div class="sg-grid sg-grid--2">' +
			field('استان', '<select class="sg-input" name="receiver.province_id">' + options(state.locations, draft.receiver.province_id, 'انتخاب کن') + '</select>', { required: true, name: 'receiver.province_id' }) +
			field('شهر', '<select class="sg-input" name="receiver.city_id"></select>', { required: true, name: 'receiver.city_id' }) +
			'</div>' +
			field('آدرس پستی', '<textarea class="sg-input" name="receiver.address" rows="3">' + esc(draft.receiver.address) + '</textarea>', { required: true, name: 'receiver.address' }) +
			field('کد پستی', '<input class="sg-input sg-ltr" name="receiver.postal_code" inputmode="numeric" maxlength="10" placeholder="۱۰ رقم بدون خط تیره" value="' + esc(draft.receiver.postal_code) + '">', { required: true, name: 'receiver.postal_code' }) +

			'<h3 class="sg-section-title">مرسوله</h3>' +
			field('وزن نهایی مرسوله با بسته‌بندی',
				'<div class="sg-input-group"><input class="sg-input sg-ltr" name="parcel.weight" inputmode="numeric" value="' + esc(draft.parcel.weight || '') + '"><span class="sg-input-group__suffix">گرم</span></div>',
				{ required: true, name: 'parcel.weight', hint: '<span>بین ۵۰ گرم تا ۳۰ کیلوگرم</span><b data-weight-kg></b>' }) +
			hint('لازمه وزن مرسوله‌ات دقیق باشه و از ترازو برای وزن‌کردن استفاده کنی. هزینهٔ ارسال بر اساس اطلاعات مرسوله محاسبه می‌شه و اگه اطلاعات دقیق نباشه، مراکز تحویل مرسوله رو قبول نمی‌کنن.', 'warning') +
			field('نوع بسته‌بندی', '<select class="sg-input" name="packaging.box_type_id">' + options(boot.box_types || [], draft.packaging.box_type_id, 'نوع بسته‌بندی رو انتخاب کن') + '</select>', { required: true, name: 'packaging.box_type_id' }) +
			'<fieldset class="sg-dims" data-dims' + (oversized ? '' : ' hidden') + ' data-field="packaging.dimensions">' +
			'<legend>ابعاد کارتن <span>(سانتی‌متر، هر کدوم حداکثر ' + fa(MAX_DIMENSION) + ')</span></legend><div class="sg-grid sg-grid--3">' +
			['length:طول', 'width:عرض', 'height:ارتفاع'].map(function (pair) {
				var key = pair.split(':')[0];
				return field(pair.split(':')[1], '<input class="sg-input sg-ltr sg-center" name="dim.' + key + '" inputmode="numeric" placeholder="—" value="' + esc(dims[key] || '') + '">', { required: true, name: 'packaging.dimensions.' + key });
			}).join('') + '</div><span class="sg-field__error" hidden></span></fieldset>' +
			field('ارزش مرسوله',
				'<div class="sg-input-group"><input class="sg-input sg-ltr" name="parcel.value" inputmode="numeric" value="' + esc(draft.parcel.value ? toUnit(draft.parcel.value) : '') + '"><span class="sg-input-group__suffix">' + esc(CUR.label) + '</span></div>',
				{ required: true, name: 'parcel.value', hint: '' }) +
			field('نوع مرسوله', '<select class="sg-input" name="parcel.category_id">' + options(boot.categories || [], draft.parcel.category_id, 'انتخاب کن') + '</select>', { name: 'parcel.category_id' }) +

			'<h3 class="sg-section-title">بسته‌بندی غیر استاندارد</h3>' +
			'<div class="sg-checks">' +
			'<label class="sg-check sg-check--boxed"><input type="checkbox" name="parcel.is_liquid"' + (draft.parcel.is_liquid ? ' checked' : '') + '> مایعات</label>' +
			'<label class="sg-check sg-check--boxed"><input type="checkbox" name="parcel.is_fragile"' + (draft.parcel.is_fragile ? ' checked' : '') + '> شکستنی</label>' +
			'<label class="sg-check sg-check--boxed"><input type="checkbox" name="parcel.non_standard"' + (draft.parcel.non_standard ? ' checked' : '') + '> بسته‌بندی نامتعارف</label>' +
			'</div>' +
			'</div></section>' +

			'<aside class="sg-stack sg-stack--lg">' +
			'<section class="sg-card"><header class="sg-card__head"><h2>فرستنده</h2></header><div class="sg-card__body">' +
			(shops.length
				? field('فروشگاه مبدأ', '<select class="sg-input" name="parcel.provider_shop_id">' + shops.map(function (shop) {
					return '<option value="' + shop.id + '"' + (String(shop.id) === String(draft.parcel.provider_shop_id) ? ' selected' : '') + '>' + esc(shop.title || shop.identifier) + '</option>';
				}).join('') + '</select>', { name: 'parcel.provider_shop_id' }) + '<p class="sg-address__text" data-shop-address></p>'
				: '<p class="sg-muted">مبدأ ارسال فعالی نداری.</p>') +
			'</div></section>' +
			itemsCard(draft) +
			'<section class="sg-card sg-card--pad"><button type="submit" class="sg-btn sg-btn--brand sg-btn--block"' + (shops.length ? '' : ' disabled title="اول یک مبدأ ارسال فعال در سلام‌هاب اضافه کن"') + '>' + (draft.id ? 'ذخیرهٔ تغییرات و ادامهٔ پرداخت' : 'ادامه و انتخاب روش ارسال') + '</button>' +
			'<p class="sg-form-note">در مرحلهٔ بعد هزینهٔ ارسال رو می‌بینی و پرداخت می‌کنی.</p></section>' +
			'</aside>' +
			'</form>';

		var form = $('form');

		function fillCities() {
			var province = (state.locations || []).filter(function (p) { return String(p.id) === form['receiver.province_id'].value; })[0];
			form['receiver.city_id'].innerHTML = options(province ? province.children : [], draft.receiver.city_id, 'انتخاب کن');
		}
		fillCities();
		on(form['receiver.province_id'], 'change', function () {
			draft.receiver.city_id = 0;
			fillCities();
		});

		function weightHint() {
			var grams = num(form['parcel.weight'].value);
			var el = $('[data-weight-kg]', form);
			if (el) {
				el.textContent = grams ? fa(grams / 1000) + ' کیلوگرم' : '';
			}
		}
		function valueHint() {
			var t = num(form['parcel.value'].value);
			var el = $('[data-field="parcel.value"] [data-hint]');
			if (el) {
				el.textContent = t ? fa(t) + ' ' + CUR.label : '';
			}
		}
		on(form['parcel.weight'], 'input', function () {
			weightHint();
			var wrap = $('[data-field="parcel.weight"]', form);
			if (wrap.classList.contains('has-error') && !weightError(num(form['parcel.weight'].value))) {
				wrap.classList.remove('has-error');
				$('.sg-field__error', wrap).hidden = true;
			}
		});
		on(form['parcel.weight'], 'blur', function () {
			var message = weightError(num(form['parcel.weight'].value));
			if (message && form['parcel.weight'].value.trim()) {
				var wrap = $('[data-field="parcel.weight"]', form);
				wrap.classList.add('has-error');
				$('.sg-field__error', wrap).textContent = message;
				$('.sg-field__error', wrap).hidden = false;
			}
		});
		on(form['parcel.value'], 'input', valueHint);
		weightHint();
		valueHint();

		function showShopAddress() {
			var el = $('[data-shop-address]');
			if (!el) {
				return;
			}
			var shop = shops.filter(function (s) { return String(s.id) === form['parcel.provider_shop_id'].value; })[0];
			el.textContent = shopAddress(shop);
		}
		on(form['parcel.provider_shop_id'], 'change', showShopAddress);
		showShopAddress();

		var boxSelect = form['packaging.box_type_id'];
		on(boxSelect, 'change', function () {
			$('[data-dims]').hidden = Number(boxSelect.value) !== LARGE_BOX;
		});

		if (isDigikala) {
			markMissing(form, missing);
		}

		on(form, 'submit', function (e) {
			e.preventDefault();
			var payload = collectDraft(form, draft);
			var weightMessage = weightError(payload.parcel.weight);
			if (weightMessage) {
				showErrors({ message: weightMessage, errors: [{ location: 'parcel.weight', message: weightMessage }] }, form);
				return;
			}
			if (!payload.packaging.box_type_id) {
				showErrors({ message: 'نوع بسته‌بندی رو انتخاب کن.', errors: [{ location: 'packaging.box_type_id', message: 'نوع بسته‌بندی رو انتخاب کن.' }] }, form);
				return;
			}
			var dimensionsMessage = dimensionsError(payload.packaging);
			if (dimensionsMessage) {
				showErrors({ message: dimensionsMessage, errors: [{ location: 'packaging.dimensions', message: dimensionsMessage }] }, form);
				return;
			}
			var button = $('button[type=submit]', form);
			busy(button, true, 'در حال ثبت…');
			api('POST', '/parcels', payload).then(function (result) {
				go('pay/' + result.parcel_id);
			}).catch(function (error) {
				busy(button, false);
				showErrors(error, form);
			});
		});
	}

	var MISSING_TEXT = {
		'packaging.box_type_id': 'کارتن مناسب این سفارش رو انتخاب کن.',
		'parcel.weight': 'دیجی‌کالا وزن نمی‌ده؛ وزن رو با ترازو وارد کن.'
	};

	function markMissing(form, missing) {
		missing.forEach(function (name) {
			var wrap = $('[data-field="' + name + '"]', form);
			if (!wrap) {
				return;
			}
			wrap.classList.add('is-missing');
			var note = document.createElement('span');
			note.className = 'sg-field__missing';
			note.textContent = MISSING_TEXT[name] || 'از دیجی‌کالا دریافت نشد؛ وارد کن.';
			wrap.appendChild(note);
			var control = form[name];
			['input', 'change'].forEach(function (event) {
				on(control, event, function () {
					if (String(control.value || '').trim()) {
						wrap.classList.remove('is-missing');
					} else {
						wrap.classList.add('is-missing');
					}
				});
			});
		});
	}

	function itemsCard(draft) {
		if (!draft.items || !draft.items.length) {
			return '';
		}
		var orderId = draft.digikala && draft.digikala.order_id;
		var head = orderId ? '<span class="sg-cell-sub">سفارش ' + esc(faId(orderId)) + '</span>' : '';
		return '<section class="sg-card"><header class="sg-card__head"><h2>محصولات</h2>' + head + '</header><div class="sg-card__body">' + itemsList(draft.items, 'image_url') + '</div></section>';
	}

	function itemsList(items, imageKey) {
		return '<div class="sg-items">' + (items || []).map(function (item) {
			var src = item[imageKey];
			return '<div class="sg-item">' + (src ? '<img class="sg-item__img" src="' + esc(src) + '" alt="">' : '<span class="sg-item__img"></span>') +
				'<div class="sg-item__body"><div class="sg-item__title">' + esc(item.title) + '</div><div class="sg-cell-sub">' + fa(item.quantity) + ' عدد · ' + money(item.price) + '</div></div></div>';
		}).join('') + '</div>';
	}

	function collectDraft(form, draft) {
		var oversized = Number(form['packaging.box_type_id'].value) === LARGE_BOX;
		var weight = num(form['parcel.weight'].value);
		var value = Math.round(num(form['parcel.value'].value) * (CUR.rial_per_unit || 1));
		var payload = JSON.parse(JSON.stringify(draft));

		payload.market = 'digikala';
		if (form.external_id) {
			payload.external_id = num(form.external_id.value) || null;
		}
		payload.receiver.name = form['receiver.name'].value.trim();
		payload.receiver.mobile = latin(form['receiver.mobile'].value).trim();
		payload.receiver.city_id = Number(form['receiver.city_id'].value) || 0;
		payload.receiver.address = form['receiver.address'].value.trim();
		payload.receiver.postal_code = latin(form['receiver.postal_code'].value).trim();

		payload.parcel.weight = weight;
		payload.parcel.value = value;
		payload.parcel.is_liquid = form['parcel.is_liquid'].checked;
		payload.parcel.is_fragile = form['parcel.is_fragile'].checked;
		payload.parcel.non_standard = form['parcel.non_standard'].checked;
		payload.parcel.category_id = Number(form['parcel.category_id'].value) || null;
		if (form['parcel.provider_shop_id']) {
			payload.parcel.provider_shop_id = Number(form['parcel.provider_shop_id'].value) || 0;
		}

		payload.packaging.box_type_id = Number(form['packaging.box_type_id'].value) || 0;
		payload.packaging.dimensions = oversized ? {
			length: num(form['dim.length'].value),
			width: num(form['dim.width'].value),
			height: num(form['dim.height'].value)
		} : null;

		if (!payload.items || !payload.items.length) {
			var category = (state.boot.categories || []).filter(function (c) { return c.id === payload.parcel.category_id; })[0];
			payload.items = [{
				title: category ? category.title : 'محصول',
				price: value,
				quantity: 1,
				net_weight: weight,
				packaged_weight: weight
			}];
		}
		return payload;
	}

	views.pay = function (route) {
		var parcelId = Number(route.path[1]);
		root.innerHTML = nav('') + header('پرداخت هزینهٔ ارسال', { back: '' }) + loading('در حال استعلام قیمت از پست…');

		var parcelPromise = api('GET', '/parcels/' + parcelId);

		Promise.all([parcelPromise, api('GET', '/parcels/' + parcelId + '/quotes'), loadLocations().catch(function () {})])
			.then(function (results) {
				renderPay(results[0], results[1]);
			})
			.catch(function (error) {
				root.innerHTML = nav('') + header('پرداخت هزینهٔ ارسال', { back: '' }) + hint(esc(error.message), 'error');
			});
	};

	function editHref(parcel) {
		return parcel.external_id && DK.cached(parcel.external_id) ? '#/send/digikala/' + parcel.external_id : '#/send/parcel/' + parcel.id;
	}

	function quoteChoice(q, name, value, checked, disabled) {
		var costs = q.costs || {};
		var raw = costs.total - ((costs.discount && costs.discount.total) || 0);
		var priced = q.costs && !q.error && costs.total !== undefined;
		return '<label class="sg-quote' + (disabled ? ' is-disabled' : '') + (checked ? ' is-selected' : '') + '">' +
			'<input type="radio" name="' + name + '" value="' + esc(value) + '"' + (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
			'<div class="sg-quote__body"><div class="sg-quote__title">' + img('post', 20, 'پست') + '<span>' + esc([q.provider && q.provider.title, q.service_name || (q.service_type && q.service_type.value)].filter(Boolean).join(' - ')) + '</span></div>' +
			(q.error ? '<div class="sg-quote__error">' + esc(q.error.message || q.error) + '</div>' : '') + '</div>' +
			(priced ? '<div class="sg-quote__price"><strong>' + money(costs.total) + '</strong>' + (raw && raw > costs.total ? '<del>' + money(raw) + '</del>' : '') + '</div>' : '') + '</label>';
	}

	function renderPay(parcel, quotes) {
		var receiver = (parcel.shipping_info && parcel.shipping_info.receiver) || {};
		var selected = (quotes.quotes || []).filter(function (q) { return q.selected; })[0] || (quotes.quotes || []).filter(function (q) { return !q.error; })[0];
		var methods = [
			{ id: PAY.WALLET, title: 'کیف پول باسلام', text: 'هزینه از موجودی کیف پول حساب باسلام کم می‌شه.' },
			{ id: PAY.VENDOR_BALANCE, title: 'تراز غرفه', text: 'هزینه از تراز غرفه‌ات در باسلام کم می‌شه.' }
		];
		var defaultMethod = Number(state.boot.settings.default_pay_method) || PAY.WALLET;

		root.innerHTML =
			nav('') +
			header('پرداخت هزینهٔ ارسال', {
				actions: '<a class="sg-btn sg-btn--sm sg-btn--outline" href="' + editHref(parcel) + '">' + ICON.edit + ' ویرایش اطلاعات مرسوله</a>'
			}) +
			'<div class="sg-form-grid">' +
			'<div class="sg-stack sg-stack--lg">' +
			'<section class="sg-card"><header class="sg-card__head"><h2>روش ارسال</h2></header>' +
			((quotes.errors || []).length ? hint(esc(quotes.errors.map(function (e) { return e.message; }).join(' ')), 'error') : '') +
			((quotes.quotes || []).length
				? '<div class="sg-quotes">' + quotes.quotes.map(function (q) {
					var checked = !!(selected && selected.hash_id === q.hash_id);
					return quoteChoice(q, 'quote', q.hash_id, checked, !!q.error);
				}).join('') + '</div>'
				: '<p class="sg-muted">روش ارسالی برای این مرسوله پیدا نشد.</p>') +
			'</section>' +
			'<section class="sg-card"><header class="sg-card__head"><h2>روش پرداخت</h2></header><div class="sg-quotes">' +
			methods.map(function (m) {
				return '<label class="sg-quote' + (m.id === defaultMethod ? ' is-selected' : '') + '"><input type="radio" name="method" value="' + m.id + '"' + (m.id === defaultMethod ? ' checked' : '') + '>' +
					'<div class="sg-quote__body"><div class="sg-quote__title">' + esc(m.title) + '</div>' +
					'<div class="sg-cell-sub">' + esc(m.text) + '</div><div class="sg-balance" data-balance-for="' + m.id + '"><span class="sg-muted"><span class="sg-spinner sg-spinner--sm"></span> در حال دریافت موجودی…</span></div></div></label>';
			}).join('') + '</div></section>' +
			'</div>' +
			'<aside><section class="sg-card"><header class="sg-card__head"><h2>خلاصه</h2>' + digikalaLabel() + '</header>' +
			'<div class="sg-address"><div class="sg-address__head"><span class="sg-address__name">' + esc(receiver.full_name) + '</span><span class="sg-muted" dir="ltr">' + esc(receiver.phone) + '</span></div>' +
			'<div class="sg-address__text">' + esc(receiver.full_address || receiver.address) + '</div></div>' +
			'<div class="sg-payable">' + img('wallet', 32) + '<span class="sg-muted">قابل پرداخت:</span><strong data-payable>—</strong></div>' +
			'<dl class="sg-costs" data-summary></dl>' +
			'<button class="sg-btn sg-btn--brand sg-btn--block sg-mt" data-pay>پرداخت و ثبت نهایی</button>' +
			'<p class="sg-form-note">پرداخت ممکنه تا یک دقیقه طول بکشه؛ پنل رو نبند.</p>' +
			'</section></aside></div>';

		function summary() {
			var hash = (root.querySelector('input[name=quote]:checked') || {}).value;
			var q = (quotes.quotes || []).filter(function (x) { return x.hash_id === hash; })[0];
			var el = $('[data-summary]');
			if (!q) {
				el.innerHTML = '';
				return;
			}
			var c = q.costs || {};
			var rows = '<div class="sg-kv"><dt>کرایهٔ پستی</dt><dd>' + money(fareOf(c)) + '</dd></div>';
			((c.discount && c.discount.items) || []).forEach(function (item) {
				rows += '<div class="sg-kv sg-kv--discount"><dt>' + esc(item.title) + '</dt><dd>' + money(Math.abs(item.amount)) + '-</dd></div>';
			});
			var extras = (c.additional && c.additional.items) || [];
			if (extras.length) {
				rows += '<details class="sg-extras"><summary><span>سایر هزینه‌های پستی</span><span>' + money(c.additional.total) + '</span></summary>' +
					extras.map(function (item) {
						return '<div class="sg-kv sg-kv--sub"><dt>' + esc(item.title) + '</dt><dd>' + money(item.amount) + '</dd></div>';
					}).join('') + '</details>';
			}
			rows += '<div class="sg-kv sg-kv--total"><dt>قابل پرداخت</dt><dd>' + money(c.total) + '</dd></div>';
			el.innerHTML = rows;
			$('[data-payable]').textContent = money(c.total);
			checkBalances();
		}

		$$('input[name=quote], input[name=method]').forEach(function (input) {
			on(input, 'change', function () {
				$$('input[name=' + input.name + ']').forEach(function (other) {
					other.closest('.sg-quote').classList.toggle('is-selected', other.checked);
				});
				summary();
			});
		});

		var balances = null;

		function selectedTotal() {
			var hash = (root.querySelector('input[name=quote]:checked') || {}).value;
			var q = (quotes.quotes || []).filter(function (x) { return x.hash_id === hash; })[0];
			return q && q.costs ? q.costs.total : 0;
		}

		function checkBalances() {
			var payButton = $('[data-pay]');
			if (!payButton) {
				return;
			}
			var total = selectedTotal();
			var usable = {};

			[PAY.WALLET, PAY.VENDOR_BALANCE].forEach(function (id) {
				var el = $('[data-balance-for="' + id + '"]');
				var input = root.querySelector('input[name=method][value="' + id + '"]');
				if (!el || !input) {
					return;
				}
				var card = input.closest('.sg-quote');
				var amount = balances ? (id === PAY.WALLET ? balances.wallet : balances.vendor) : null;

				if (!balances || amount === null || amount === undefined) {
					usable[id] = true;
					input.disabled = false;
					card.classList.remove('is-locked');
					if (balances) {
						el.innerHTML = id === PAY.WALLET && balances.charge_url
							? '<a class="sg-btn sg-btn--sm sg-btn--outline" href="' + esc(balances.charge_url) + '" target="_blank" rel="noopener">' + ICON.plus + ' افزایش اعتبار</a>'
							: '';
					}
					return;
				}

				var enough = amount >= total;
				usable[id] = enough;
				input.disabled = !enough;
				card.classList.toggle('is-locked', !enough);
				if (!enough && input.checked) {
					input.checked = false;
				}

				el.innerHTML = '<span class="sg-balance__amount' + (enough ? '' : ' is-short') + '">' + (id === PAY.VENDOR_BALANCE ? 'تراز غرفه: ' : 'موجودی: ') + money(amount) + '</span>' +
					(enough ? '' : '<span class="sg-balance__warn">' + money(total - amount) + ' کم داری' + (id === PAY.VENDOR_BALANCE ? '؛ این روش برای این مرسوله قابل انتخاب نیست' : '') + '</span>') +
					(id === PAY.WALLET ? '<a class="sg-btn sg-btn--sm' + (enough ? ' sg-btn--outline' : '') + '" href="' + esc(balances.charge_url) + '" target="_blank" rel="noopener" data-charge>' + ICON.plus + ' افزایش اعتبار</a>' : '') +
					'<button type="button" class="sg-btn sg-btn--sm sg-btn--ghost" data-refresh-balance>به‌روزرسانی</button>';
			});

			if (!root.querySelector('input[name=method]:checked')) {
				var fallback = [PAY.WALLET, PAY.VENDOR_BALANCE].filter(function (id) { return usable[id]; })[0];
				if (fallback) {
					root.querySelector('input[name=method][value="' + fallback + '"]').checked = true;
				}
			}
			$$('input[name=method]').forEach(function (other) {
				other.closest('.sg-quote').classList.toggle('is-selected', other.checked);
			});

			$$('[data-refresh-balance]').forEach(function (b) {
				on(b, 'click', function (e) {
					e.preventDefault();
					loadBalances();
				});
			});

			var none = !root.querySelector('input[name=method]:checked');
			if (!payButton.classList.contains('is-busy')) {
				payButton.disabled = none;
				payButton.textContent = none ? 'موجودی کافی نیست؛ اول کیف پول رو شارژ کن' : 'پرداخت و ثبت نهایی';
			}
		}

		function loadBalances() {
			return api('GET', '/balances').then(function (data) {
				balances = data;
				checkBalances();
			}).catch(function () {
				balances = { wallet: null, vendor: null };
				checkBalances();
			});
		}

		function onFocus() {
			if (!document.body.contains(root.querySelector('[data-pay]'))) {
				window.removeEventListener('focus', onFocus);
				return;
			}
			loadBalances();
		}
		window.addEventListener('focus', onFocus);
		summary();
		loadBalances();

		on($('[data-pay]'), 'click', function (e) {
			var button = e.currentTarget;
			var hash = (root.querySelector('input[name=quote]:checked') || {}).value;
			var method = Number((root.querySelector('input[name=method]:checked') || {}).value);
			if (!hash) {
				toast('روش ارسال رو انتخاب کن.', 'error');
				return;
			}
			busy(button, true, 'در حال پرداخت…');
			var chosen = (quotes.quotes || []).filter(function (q) { return q.hash_id === hash; })[0];
			var step = chosen && chosen.selected ? Promise.resolve() : api('PUT', '/parcels/' + parcel.id + '/quotes', { hash: hash });
			step.then(function () {
				return api('POST', '/parcels/' + parcel.id + '/pay', { method: method });
			}).then(function (result) {
				busy(button, false);
					state.boot.stats = null;
				paidModal(parcel, result);
			}).catch(function (error) {
				busy(button, false);
				toast(error.message, 'error');
			});
		});
	}

	function paidModal(parcel, result) {
		var node = result.delivery_node || {};
		var m = modal('پرداخت موفق',
			'<div class="sg-paid">' + img('success', 96) +
			'<h3 class="sg-paid__title">پرداخت با موفقیت انجام شد</h3>' +
			'<p class="sg-paid__text">برچسب پستی و کدرهگیری برای مرسوله‌ات صادر شد. فقط <strong>۲۴ ساعت</strong> فرصت داری که برچسب پستی رو پرینت کنی و روی بسته بچسبونی و بسته رو به مرکز تحویل منطقه پستی تحویل بدی.</p>' +
			(node.title ? '<div class="sg-paid__row"><span>مرکز تحویل مرسوله:</span><strong>' + esc(node.title) + '</strong></div>' : '') +
			(node.address ? '<div class="sg-paid__row sg-paid__row--block"><span>آدرس مرکز تحویل:</span><strong>' + esc(node.address) + '</strong></div>' : '') +
			'<div class="sg-paid__tracking" data-paid-tracking></div>' +
			'</div>',
			'<button class="sg-btn sg-btn--outline" data-close>مشاهدهٔ مرسوله</button><button class="sg-btn" data-print>' + ICON.print + ' چاپ برچسب پستی</button>',
			{ onClose: function () { if (location.hash.indexOf('#/pay/') === 0) { go('parcel/' + parcel.id); } } }
		);
		on($('[data-print]', m.el), 'click', function (e) { printLabels([parcel.id], e.currentTarget); });
		api('GET', '/parcels/' + parcel.id).then(function (fresh) {
			var box = $('[data-paid-tracking]', m.el);
			if (box && fresh.tracking_code) {
				box.innerHTML = trackingBox(fresh.tracking_code, true);
			}
		}).catch(function () {});
	}

	views.parcel = function (route) {
		var id = Number(route.path[1]);
		root.innerHTML = nav('parcels') + header('جزئیات مرسوله', { back: 'parcels' }) + loading();

		api('GET', '/parcels/' + id)
			.then(function (parcel) {
				return loadLocations().catch(function () {}).then(function () { renderParcel(parcel, route.query.from); });
			})
			.catch(function (error) {
				root.innerHTML = nav('parcels') + header('جزئیات مرسوله', { back: 'parcels' }) + hint(esc(error.message), 'error');
			});
	};

	function renderParcel(parcel, from) {
		var back = from !== undefined ? from : 'parcels';
		var info = parcel.shipping_info || {};
		var receiver = info.receiver || {};
		var sender = info.sender || {};
		var status = parcel.status ? parcel.status.id : 0;
		var printable = status && status !== STATUS.NEW && status !== STATUS.DELETED;
		var invoice = parcel.invoice;
		var dk = parcel.digikala;

		var actions = '';
		if (status === STATUS.NEW) {
			actions += '<a class="sg-btn sg-btn--sm" href="#/pay/' + parcel.id + '">پرداخت هزینهٔ ارسال</a>';
			actions += '<a class="sg-btn sg-btn--sm sg-btn--outline" href="' + editHref(parcel) + '">' + ICON.edit + ' ویرایش</a>';
		}
		if (printable) {
			actions += '<button class="sg-btn sg-btn--sm" data-print>' + ICON.print + ' چاپ برچسب</button>';
		}
		if (status === STATUS.SUBMITTED) {
			actions += '<button class="sg-btn sg-btn--sm sg-btn--outline" data-ready-to-collect title="به پست اعلام می‌شه که بسته آمادهٔ تحویل گرفتنه">آماده قبول</button>';
			actions += '<button class="sg-btn sg-btn--sm sg-btn--danger" data-cancel>لغو مرسوله</button>';
		}

		function row(label, value) {
			return '<div class="sg-kv"><dt>' + label + '</dt><dd>' + value + '</dd></div>';
		}

		root.innerHTML =
			nav('parcels') +
			header('مرسوله ' + faId(parcel.id), { back: back, actions: actions }) +
			'<div class="sg-form-grid">' +
			'<div class="sg-stack sg-stack--lg">' +
			'<section class="sg-card"><header class="sg-card__head"><h2>وضعیت</h2>' + statusBadge(parcel.status) + '</header>' +
			(parcel.tracking_code ? trackingBox(parcel.tracking_code, true) : '') +
			'<dl class="sg-kvs">' +
			(parcel.provider_status && parcel.provider_status.title ? row('وضعیت در پست', esc(parcel.provider_status.title)) : '') +
			(parcel.tracking_code ? row('رهگیری در سایت پست', '<a class="sg-link" href="' + esc(CFG.POST_TRACKING_URL + encodeURIComponent(parcel.tracking_code)) + '" target="_blank" rel="noopener">tracking.post.ir ' + ICON.external + '</a>') : '') +
			(info.method ? row('روش ارسال', esc(info.method.title)) : '') +
			(info.delivery_node ? row('مرکز تحویل', esc(info.delivery_node.title)) : '') +
			row('تاریخ ثبت', faDate(parcel.created_at, true)) +
			(dk && dk.order_id ? row('سفارش دیجی‌کالا', esc(faId(dk.order_id))) : '') +
			(parcel.external_id ? row('شناسهٔ مرسوله در دیجی‌کالا', '<span dir="ltr">' + esc(faId(parcel.external_id)) + '</span>') : '') +
			'</dl></section>' +
			'<section class="sg-card"><header class="sg-card__head"><h2>رویدادهای ارسال</h2></header><div data-track><p class="sg-muted">در حال دریافت…</p></div></section>' +
			'</div><aside class="sg-stack sg-stack--lg">' +
			'<section class="sg-card"><header class="sg-card__head"><h2>گیرنده</h2>' + digikalaLabel() + '</header>' +
			'<div class="sg-address"><div class="sg-address__head"><span class="sg-address__name">' + esc(receiver.full_name) + '</span><span class="sg-muted" dir="ltr">' + esc(receiver.phone) + '</span></div>' +
			'<div class="sg-address__text">' + esc(receiver.full_address || receiver.address) + '</div>' +
			'<div class="sg-muted">کد پستی: <span dir="ltr">' + esc(receiver.postal_code) + '</span></div></div></section>' +
			'<section class="sg-card"><header class="sg-card__head"><h2>فرستنده</h2></header>' +
			'<div class="sg-address"><span class="sg-address__name">' + esc(sender.full_name) + '</span><div class="sg-address__text">' + esc(sender.full_address || sender.address) + '</div></div></section>' +
			'<section class="sg-card"><header class="sg-card__head"><h2>مرسوله</h2></header><dl class="sg-kvs">' +
			row('وزن', parcel.weight ? fa(parcel.weight) + ' گرم' : '—') +
			(parcel.box_type ? row('بسته‌بندی', esc(parcel.box_type.title)) : '') +
			row('ارزش', money(parcel.value)) +
			(invoice ? row('هزینهٔ ارسال', '<strong>' + money(invoice.amount) + '</strong>') : '') +
			'</dl>' +
			(invoice && invoice.status_label ? '<div class="sg-cell-sub">' + esc(invoice.status_label) + '</div>' : '') +
			((parcel.items || []).length ? '<div class="sg-mt">' + itemsList(parcel.items, 'image') + '</div>' : '') +
			'</section>' +
			'</aside></div>';

		on($('[data-print]'), 'click', function (e) { printLabels([parcel.id], e.currentTarget); });
		on($('[data-ready-to-collect]'), 'click', function (e) {
			var button = e.currentTarget;
			busy(button, true);
			api('POST', '/parcels/' + parcel.id + '/ready-to-collect').then(function () {
				toast('به پست اعلام شد که مرسوله آمادهٔ قبوله.', 'success');
				router();
			}).catch(function (error) {
				busy(button, false);
				toast(error.message, 'error');
			});
		});

		on($('[data-cancel]'), 'click', function (e) {
			var button = e.currentTarget;
			confirmModal('لغو مرسوله', 'کد رهگیری باطل می‌شه و هزینهٔ ارسال به حسابت برمی‌گرده. مطمئنی؟', 'لغو مرسوله', true).then(function (ok) {
				if (!ok) {
					return;
				}
				busy(button, true);
				api('POST', '/parcels/' + parcel.id + '/cancel').then(function () {
					toast('مرسوله لغو شد و هزینه برگشت داده شد.', 'success');
					router();
				}).catch(function (error) {
					busy(button, false);
					toast(error.message, 'error');
				});
			});
		});

		if (status && status !== STATUS.NEW) {
			api('GET', '/parcels/' + parcel.id + '/track').then(function (result) {
				var events = result.data || [];
				$('[data-track]').innerHTML = events.length
					? '<ol class="sg-timeline">' + events.map(function (ev) {
						return '<li><div class="sg-timeline__title">' + esc(ev.description || ev.state || (ev.status && ev.status.title)) + '</div><div class="sg-cell-sub">' + faDate(ev.occurred_at, true) + '</div></li>';
					}).join('') + '</ol>'
					: '<p class="sg-muted">هنوز رویدادی از پست ثبت نشده است.</p>';
			}).catch(function () {
				$('[data-track]').innerHTML = '<p class="sg-muted">رویدادها در دسترس نیست.</p>';
			});
		} else {
			$('[data-track]').innerHTML = '<p class="sg-muted">بعد از پرداخت هزینهٔ ارسال، رویدادهای پست اینجا نمایش داده می‌شه.</p>';
		}
	}

	views.bulk = function (route) {
		var ids = (route.query.digikala || '').split(',').map(function (id) { return decodeURIComponent(id); }).filter(Boolean);
		var back = '';

		root.innerHTML = nav('') + header('ارسال گروهی با سلام‌گیت', { back: back }) + loading('در حال آماده‌سازی…');

		var loader = Promise.all(ids.map(function (id) {
			return api('GET', '/drafts/digikala/' + id).then(function (data) {
				if (isPaid(data.parcel)) {
					return null;
				}
				var draft = data.draft;
				if (data.parcel && data.parcel.status && data.parcel.status.id === STATUS.NEW) {
					draft.id = data.parcel.id;
				}
				return { key: 'd' + id, label: '#' + faId(data.order.order_id || id), draft: draft };
			}).catch(function (error) {
				if (error.code === 'digikala_missing') {
					toast(error.message, 'error');
					return null;
				}
				throw error;
			});
		})).then(function (rows) {
			return rows.filter(Boolean);
		});

		Promise.all([loader, loadLocations()]).then(function (results) {
			renderBulk(results[0], back);
		}).catch(function (error) {
			root.innerHTML = nav(back) + header('ارسال گروهی با سلام‌گیت', { back: back }) + hint(esc(error.message), 'error');
		});
	};

	function renderBulk(rows, back) {
		var boot = state.boot;
		var shops = activeShops();
		var boxes = (boot.box_types || []).filter(function (b) { return b.id !== LARGE_BOX; });
		var title = 'ارسال گروهی با سلام‌گیت';
		var quotes = null;
		var service = null;
		var balances = null;
		var paying = false;
		var selecting = false;
		var paid = [];

		if (!rows.length) {
			root.innerHTML = nav('') + header(title, { back: back }) + hint('سفارش ارسال‌نشده‌ای انتخاب نشده است.', 'warning');
			return;
		}
		if (!shops.length) {
			root.innerHTML = nav('') + header(title, { back: back }) + originNotice();
			return;
		}
		var dropped = rows.length - BULK_LIMIT;
		rows = rows.slice(0, BULK_LIMIT);

		var methods = [{ id: PAY.WALLET, title: 'کیف پول باسلام' }, { id: PAY.VENDOR_BALANCE, title: 'تراز غرفه' }];
		var defaultMethod = Number(boot.settings.default_pay_method) || PAY.WALLET;
		var defaultShop = boot.settings.default_shop_id || (shops[0] && shops[0].id);

		root.innerHTML =
			nav('') +
			header(title, { back: back, description: fa(rows.length) + ' سفارش دیجی‌کالا برای ارسال انتخاب شده.' }) +
			(dropped > 0 ? hint('هر بار حداکثر ' + fa(BULK_LIMIT) + ' سفارش با هم ارسال می‌شه؛ ' + fa(dropped) + ' سفارش آخر رو دفعهٔ بعد بفرست.', 'warning') : '') +
			hint('وزن دقیق و بسته‌بندی هر سفارش رو چک کن. یک روش ارسال برای همهٔ مرسوله‌ها انتخاب می‌شه؛ مرسوله‌ای که اون روش رو نداره پرداخت نمی‌شه. سفارشی که اطلاعات گیرنده‌اش کامله گروهی فرستاده می‌شه؛ بقیه رو تکی بفرست.', 'warning') +
			'<div class="sg-form-grid sg-bulk">' +
			'<div class="sg-stack sg-stack--lg">' +
			'<section class="sg-card" data-progress hidden></section>' +
			'<section class="sg-card"><div class="sg-grid sg-grid--2">' +
			field('فروشگاه مبدأ', '<select class="sg-input" name="shop">' + shops.map(function (shop) {
				return '<option value="' + shop.id + '"' + (String(shop.id) === String(defaultShop) ? ' selected' : '') + '>' + esc(shop.title || shop.identifier) + '</option>';
			}).join('') + '</select>') +
			field('بسته‌بندی همه', '<select class="sg-input" name="box_all">' + options(boxes, '', 'بدون تغییر') + '</select>') +
			'</div></section>' +
			'<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>سفارش</th><th>گیرنده</th><th>وزن (گرم)</th><th>بسته‌بندی</th><th>هزینهٔ ارسال</th><th>وضعیت</th></tr></thead><tbody>' +
			rows.map(function (row) {
				var r = row.draft.receiver;
				var city = state.cityIndex[r.city_id];
				return '<tr class="sg-bulk-row" data-key="' + esc(row.key) + '"><td><div class="sg-cell-main">' + esc(row.label) + '</div></td>' +
					'<td><div class="sg-cell-main">' + esc(r.name || '—') + '</div><div class="sg-cell-sub">' + esc(city ? city.province + '، ' + city.title : 'شهر نامشخص') + '</div></td>' +
					'<td><input class="sg-input sg-input--sm sg-ltr" data-weight inputmode="numeric" aria-label="وزن (گرم)" value="' + esc(row.draft.parcel.weight || '') + '"></td>' +
					'<td><select class="sg-input sg-input--sm" data-box aria-label="بسته‌بندی">' + options(boxes, row.draft.packaging.box_type_id, 'انتخاب کن') + '</select></td>' +
					'<td data-cost><span class="sg-muted">—</span></td>' +
					'<td class="sg-row-status" data-status><span class="sg-muted">در حال آماده‌سازی…</span></td></tr>';
			}).join('') + '</tbody></table></div></div>' +

			'<aside><section class="sg-card"><header class="sg-card__head"><h2>پرداخت</h2></header><div class="sg-stack">' +
			'<div class="sg-payable">' + img('wallet', 32) + '<span class="sg-muted">قابل پرداخت:</span><strong data-sum>—</strong><span class="sg-muted" data-count></span></div>' +
			'<div><div class="sg-field__label">روش ارسال</div><div class="sg-quotes" data-services><span class="sg-muted">در حال استعلام…</span></div></div>' +
			'<div><div class="sg-field__label">روش پرداخت</div><div class="sg-quotes">' + methods.map(function (m) {
				return '<label class="sg-quote' + (m.id === defaultMethod ? ' is-selected' : '') + '"><input type="radio" name="method" value="' + m.id + '"' + (m.id === defaultMethod ? ' checked' : '') + '>' +
					'<div class="sg-quote__body"><div class="sg-quote__title">' + esc(m.title) + '</div><div class="sg-balance" data-balance-for="' + m.id + '"></div></div></label>';
			}).join('') + '</div></div>' +
			'<dl class="sg-costs" data-summary></dl>' +
			'<button class="sg-btn sg-btn--brand sg-btn--block" data-run disabled>شروع پرداخت</button>' +
			'<button class="sg-btn sg-btn--outline sg-btn--block" data-print hidden>' + ICON.print + ' چاپ گروهی برچسب</button>' +
			'</div></section></aside></div>';

		function trOf(row) {
			return $('[data-key="' + row.key + '"]');
		}

		function rowOf(key) {
			return rows.filter(function (r) { return r.key === key; })[0];
		}

		function rowOfParcel(id) {
			return rows.filter(function (r) { return r.draft.id === id; })[0];
		}

		function quoteOf(row) {
			return (row.quotes || []).filter(function (q) { return q.service_type && q.service_type.id === service && q.costs; })[0];
		}

		function chosen() {
			return ((quotes && quotes.quotes) || []).filter(function (q) { return q.service_type && q.service_type.id === service; })[0];
		}

		function payable() {
			return rows.filter(function (row) { return row.draft.id && !row.done && !row.error && !row.quoteError && quoteOf(row); });
		}

		function badge(type, text) {
			return '<span class="sg-badge' + (type ? ' sg-badge--' + type : '') + '">' + text + '</span>';
		}

		var PAYMENT_BADGE = {
			pending: function () { return badge('', 'در صف پرداخت'); },
			processing: function () { return badge('primary', '<span class="sg-spinner"></span> در حال پرداخت'); },
			paid: function (row) { return badge('success', ICON.check + ' تأیید شد') + ' <a href="#/parcel/' + row.draft.id + '">جزئیات</a>'; },
			failed: function (row) { return badge('error', esc(row.payment.error || 'پرداخت نشد.')); },
			manual_review: function () { return badge('warning', 'نیازمند بررسی پشتیبانی'); }
		};

		function paintRow(row) {
			var tr = trOf(row);
			if (!tr) {
				return;
			}
			var q = quoteOf(row);
			$('[data-weight]', tr).classList.toggle('is-invalid', !!row.weightError);
			$$('input, select', tr).forEach(function (el) { el.disabled = paying || !!row.done; });
			$('[data-cost]', tr).innerHTML = q ? money(q.costs.total) : '<span class="sg-muted">—</span>';

			var status;
			if (row.payment && PAYMENT_BADGE[row.payment.status]) {
				status = PAYMENT_BADGE[row.payment.status](row);
			} else if (row.busy) {
				status = '<span class="sg-muted">' + esc(row.busy) + '</span>';
			} else if (row.error || row.quoteError) {
				status = badge('error', esc(row.error || row.quoteError)) +
					(row.draft.id || paying ? '' : ' <button type="button" class="sg-btn sg-btn--sm sg-btn--ghost" data-remove>حذف از این ارسال</button>') +
					(row.draft.id || paying ? '' : ' <a class="sg-btn sg-btn--sm sg-btn--ghost" href="#/send/digikala/' + encodeURIComponent(row.draft.digikala ? row.draft.digikala.shipment_id : '') + '">ارسال تکی</a>');
			} else if (!row.draft.id) {
				status = rows.some(function (other) { return !other.draft.id && other.error; })
					? badge('warning', 'منتظر اصلاح سفارش‌های دارای خطا')
					: '<span class="sg-muted">—</span>';
			} else if (!quotes) {
				status = '<span class="sg-muted">در حال استعلام…</span>';
			} else if (!q) {
				status = badge('warning', 'روش ارسال انتخاب‌شده برای این مرسوله نیست');
			} else {
				status = badge('', 'قابل پرداخت');
			}
			$('[data-status]', tr).innerHTML = status;
		}

		function paintServices() {
			var el = $('[data-services]');
			var list = (quotes && quotes.quotes) || [];
			if (!list.length) {
				el.innerHTML = '<span class="sg-muted">' + (quotes ? 'روش ارسالی برای این مرسوله‌ها پیدا نشد.' : 'در حال استعلام…') + '</span>';
				return;
			}
			el.innerHTML = list.map(function (q) {
				return quoteChoice(q, 'service', q.service_type.id, q.service_type.id === service, !(q.hash_id && !paying && !selecting));
			}).join('');
			$$('input[name=service]').forEach(function (input) {
				on(input, 'change', function () {
					service = Number(input.value);
					paint();
					select();
				});
			});
		}

		function select() {
			var q = chosen();
			var ids = payable().map(function (row) { return row.draft.id; });
			if (!q || q.selected || !ids.length) {
				return Promise.resolve();
			}
			selecting = true;
			summary();
			return api('PUT', '/parcels/quotes', { parcel_ids: ids, hash: q.hash_id }).then(function (result) {
				(result.parcels || []).forEach(function (item) {
					if (item.error) {
						rowOfParcel(item.parcel_id).quoteError = item.error;
					}
				});
				quotes.quotes.forEach(function (other) { other.selected = other === q; });
			}).catch(function (error) {
				toast(error.message, 'error');
				if ((error.errors || []).some(function (item) { return item.location === 'body.hash'; })) {
					selecting = false;
					return quoteAll();
				}
			}).then(function () {
				selecting = false;
				paint();
			});
		}

		function summary() {
			var list = payable();
			var q = chosen();
			var costs = list.length && q && q.costs ? q.costs : null;
			var total = costs ? costs.total : 0;
			var discount = costs && costs.discount ? Math.abs(costs.discount.total || 0) : 0;
			$('[data-sum]').textContent = costs ? money(total) : '—';
			$('[data-count]').textContent = list.length ? fa(list.length) + ' مرسوله' : '';
			$('[data-summary]').innerHTML = costs
				? '<div class="sg-kv"><dt>جمع هزینهٔ ارسال</dt><dd>' + money(total + discount) + '</dd></div>' +
					(discount ? '<div class="sg-kv sg-kv--discount"><dt>جمع تخفیف</dt><dd>' + money(discount) + '-</dd></div>' : '')
				: '';

			var usable = {};
			methods.forEach(function (m) {
				var el = $('[data-balance-for="' + m.id + '"]');
				var input = root.querySelector('input[name=method][value="' + m.id + '"]');
				var card = input.closest('.sg-quote');
				var amount = balances && m.id === PAY.WALLET ? balances.wallet : (balances && m.id === PAY.VENDOR_BALANCE ? balances.vendor : null);
				if (amount === null || amount === undefined) {
					usable[m.id] = true;
					input.disabled = false;
					card.classList.remove('is-locked');
					el.innerHTML = m.id === PAY.WALLET && balances && balances.charge_url
						? '<a class="sg-btn sg-btn--sm sg-btn--outline" href="' + esc(balances.charge_url) + '" target="_blank" rel="noopener">' + ICON.plus + ' افزایش اعتبار</a>'
						: '';
					return;
				}
				var enough = amount >= total;
				usable[m.id] = enough;
				input.disabled = !enough;
				card.classList.toggle('is-locked', !enough);
				if (!enough && input.checked) {
					input.checked = false;
				}
				el.innerHTML = '<span class="sg-balance__amount' + (enough ? '' : ' is-short') + '">' + (m.id === PAY.VENDOR_BALANCE ? 'تراز غرفه: ' : 'موجودی: ') + money(amount) + '</span>' +
					(enough ? '' : '<span class="sg-balance__warn">' + money(total - amount) + ' کم داری</span>') +
					(m.id === PAY.WALLET ? '<a class="sg-btn sg-btn--sm' + (enough ? ' sg-btn--outline' : '') + '" href="' + esc(balances.charge_url) + '" target="_blank" rel="noopener">' + ICON.plus + ' افزایش اعتبار</a>' : '');
			});
			if (!root.querySelector('input[name=method]:checked')) {
				var fallback = methods.filter(function (m) { return usable[m.id]; })[0];
				if (fallback) {
					root.querySelector('input[name=method][value="' + fallback.id + '"]').checked = true;
				}
			}
			$$('input[name=method]').forEach(function (other) {
				other.closest('.sg-quote').classList.toggle('is-selected', other.checked);
			});

			var run = $('[data-run]');
			if (!run.classList.contains('is-busy')) {
				var noMethod = !root.querySelector('input[name=method]:checked');
				run.disabled = paying || selecting || !list.length || noMethod;
				run.textContent = paying ? 'در حال پرداخت…' : (noMethod && list.length ? 'موجودی کافی نیست؛ اول کیف پول رو شارژ کن' : 'شروع پرداخت' + (costs ? ' (' + money(total) + ')' : ''));
			}
			$('[name=shop]').disabled = paying;
			$('[name=box_all]').disabled = paying;
		}

		function paint() {
			rows.forEach(paintRow);
			paintServices();
			summary();
		}

		function createNew() {
			var list = rows.filter(function (row) { return !row.draft.id; });
			if (!list.length) {
				return Promise.resolve();
			}
			if (list.filter(readRow).length < list.length) {
				blocked();
				return Promise.resolve();
			}
			list.forEach(function (row) { row.busy = 'در حال ساخت مرسوله…'; paintRow(row); });
			return api('POST', '/parcels/bulk', { drafts: list.map(function (row) { return row.draft; }) })
				.then(function (result) {
					(result.parcels || []).forEach(function (created, index) {
						list[index].draft.id = created.parcel_id;
					});
				})
				.catch(function (error) {
					var located = false;
					(error.errors || []).forEach(function (item) {
						var match = /^body\.parcels\.(\d+)/.exec(item.location || '');
						var row = match && list[match[1]];
						if (row && !row.error) {
							row.error = item.message;
							located = true;
						}
					});
					if (!located) {
						list.forEach(function (row) { row.error = error.message; });
					}
					blocked();
				})
				.then(function () {
					list.forEach(function (row) { row.busy = null; });
				});
		}

		function blocked() {
			var count = rows.filter(function (row) { return !row.draft.id && row.error; }).length;
			toast(fa(count) + ' سفارش خطا داره؛ تا اصلاح یا حذفشون از این ارسال، هیچ‌کدوم از سفارش‌های جدید ساخته نمی‌شه.', 'error');
		}

		function remove(row) {
			rows = rows.filter(function (other) { return other !== row; });
			trOf(row).remove();
			if (!rows.length) {
				go(back);
				return Promise.resolve();
			}
			return createNew().then(quoteAll);
		}

		function upsert(list) {
			return list.reduce(function (chain, row) {
				return chain.then(function () {
					row.busy = 'در حال به‌روزرسانی مرسوله…';
					paintRow(row);
					return api('POST', '/parcels', row.draft).then(function (result) {
						row.draft.id = result.parcel_id;
					}).catch(function (error) {
						row.error = error.message;
					}).then(function () {
						row.busy = null;
					});
				});
			}, Promise.resolve());
		}

		function patch(list) {
			if (!list.length) {
				return Promise.resolve();
			}
			list.forEach(function (row) { row.busy = 'در حال به‌روزرسانی مرسوله…'; paintRow(row); });
			return api('PATCH', '/parcels/bulk', {
				parcels: list.map(function (row) {
					return { id: row.draft.id, weight: row.draft.parcel.weight, box_type_id: row.draft.packaging.box_type_id };
				})
			}).catch(function (error) {
				list.forEach(function (row) { row.error = error.message; });
			}).then(function () {
				list.forEach(function (row) { row.busy = null; });
			});
		}

		function readRow(row) {
			var tr = trOf(row);
			row.draft.parcel.weight = num($('[data-weight]', tr).value);
			row.draft.packaging.box_type_id = Number($('[data-box]', tr).value) || 0;
			row.draft.parcel.provider_shop_id = Number($('[name=shop]').value);
			row.weightError = weightError(row.draft.parcel.weight);
			row.error = row.weightError || (row.draft.packaging.box_type_id ? null : 'بسته‌بندی رو انتخاب کن.') || receiverError(row.draft);
			row.quotes = null;
			row.quoteError = null;
			row.payment = row.payment && row.payment.status === 'failed' ? null : row.payment;
			return !row.error;
		}

		function receiverError(draft) {
			var missing = missingFields(draft).filter(function (name) { return name.indexOf('receiver.') === 0; });
			return missing.length ? 'اطلاعات گیرنده از دیجی‌کالا کامل نیست.' : null;
		}

		function update(list, whole) {
			var ready = list.filter(function (row) { return !row.done && readRow(row); });
			var made = ready.filter(function (row) { return row.draft.id; });
			quotes = null;
			paint();
			return (whole ? upsert(made) : patch(made))
				.then(createNew)
				.then(quoteAll);
		}

		function quoteAll() {
			var list = rows.filter(function (row) { return row.draft.id && !row.done && !row.error; });
			if (!list.length) {
				quotes = { quotes: [] };
				paint();
				return Promise.resolve();
			}
			quotes = null;
			paint();
			return api('POST', '/parcels/quotes', { parcel_ids: list.map(function (row) { return row.draft.id; }) })
				.then(applyQuotes)
				.catch(function (error) {
					quotes = { quotes: [] };
					list.forEach(function (row) { row.quoteError = error.message; });
					paint();
				});
		}

		function applyQuotes(result) {
			quotes = result;
			(result.parcels || []).forEach(function (item) {
				var row = rowOfParcel(item.parcel_id);
				if (row) {
					row.quotes = item.quotes || [];
					row.quoteError = item.error || null;
				}
			});
			var usable = (result.quotes || []).filter(function (q) { return q.hash_id; });
			var keep = usable.filter(function (q) { return q.service_type.id === service; })[0];
			var pick = keep || usable.filter(function (q) { return q.selected; })[0] || usable.slice().sort(function (a, b) { return a.costs.total - b.costs.total; })[0];
			service = pick ? pick.service_type.id : null;
			paint();
			return select();
		}

		function progress(result) {
			var el = $('[data-progress]');
			var done = result.paid + result.failed + result.manual_review;
			var fixes = result.failed + result.manual_review;
			var finished = !result.pending && !result.processing;
			el.hidden = false;
			el.innerHTML = '<header class="sg-card__head"><h2>' + (finished
				? 'پرداخت ' + fa(result.paid) + ' مرسوله از ' + fa(result.total) + ' مرسوله تأیید شد'
				: 'در حال پرداخت مرسوله‌ها') + '</h2></header>' +
				(finished && fixes ? '<p class="sg-muted">مرسوله‌هایی که به خطا خوردن رو اصلاح کن و دوباره برای پرداختشون اقدام کن.</p>' : '') +
				(finished ? '' : '<div class="sg-progress"><div class="sg-progress__bar" style="width:' + Math.round(100 * done / Math.max(1, result.total)) + '%"></div></div>' +
					'<div class="sg-progress__meta"><span>' + fa(done) + ' از ' + fa(result.total) + '</span></div>') +
				'<div class="sg-kv"><dt>تأییدشده</dt><dd>' + fa(result.paid) + ' مرسوله</dd></div>' +
				'<div class="sg-kv"><dt>نیازمند اصلاح</dt><dd>' + fa(fixes) + ' مرسوله</dd></div>' +
				(finished && result.paid ? hint('کد رهگیری هر سفارش رو از فهرست «سفارش‌های دیجی‌کالا» کپی کن و در پنل دیجی‌کالا وارد کن.', 'success') : '');

			(result.parcels || []).forEach(function (item) {
				var row = rowOfParcel(item.parcel_id);
				if (!row) {
					return;
				}
				row.payment = item.status ? item : null;
				if (item.status === 'paid' && !row.done) {
					row.done = true;
					paid.push(row.draft.id);
				}
			});
			return finished;
		}

		function finish() {
			paying = false;
			state.boot.stats = null;
			var printButton = $('[data-print]');
			if (paid.length) {
				printButton.hidden = false;
				printButton.innerHTML = ICON.print + ' چاپ گروهی برچسب (' + fa(paid.length) + ')';
			}
			return loadBalances().then(quoteAll);
		}

		function poll(ids) {
			if (!document.body.contains($('[data-progress]'))) {
				return;
			}
			api('GET', '/parcels/payments', null, { parcel_ids: ids }).then(function (result) {
				if (progress(result)) {
					return finish();
				}
				paint();
				setTimeout(function () { poll(ids); }, 3000);
			}).catch(function () {
				setTimeout(function () { poll(ids); }, 6000);
			});
		}

		function resume() {
			var ids = rows.filter(function (row) { return row.draft.id; }).map(function (row) { return row.draft.id; });
			if (!ids.length) {
				return Promise.resolve();
			}
			return api('GET', '/parcels/payments', null, { parcel_ids: ids }).then(function (result) {
				var running = (result.parcels || []).filter(function (item) { return item.status === 'pending' || item.status === 'processing'; });
				if (!running.length) {
					return;
				}
				var followed = running.map(function (item) { return item.parcel_id; });
				paying = true;
				progress({ total: running.length, pending: 1, processing: 0, paid: 0, failed: 0, manual_review: 0, parcels: running });
				paint();
				poll(followed);
			}).catch(function () {});
		}

		function pay(button) {
			var list = payable();
			var q = chosen();
			var method = Number((root.querySelector('input[name=method]:checked') || {}).value);
			var ids = list.map(function (row) { return row.draft.id; });
			busy(button, true, 'در حال ثبت پرداخت…');

			var selectStep = q.selected ? Promise.resolve(null) : api('PUT', '/parcels/quotes', { parcel_ids: ids, hash: q.hash_id });
			return selectStep.then(function (result) {
				(result ? result.parcels || [] : []).forEach(function (item) {
					if (item.error) {
						rowOfParcel(item.parcel_id).quoteError = item.error;
					}
				});
				ids = payable().map(function (row) { return row.draft.id; });
				if (!ids.length) {
					throw new Error('روش ارسال انتخاب‌شده برای هیچ‌کدوم از مرسوله‌ها ثبت نشد.');
				}
				return api('POST', '/parcels/payments', { parcel_ids: ids, method: method });
			}).then(function (result) {
				busy(button, false);
				paying = true;
				if (progress(result)) {
					paint();
					return finish();
				}
				paint();
				setTimeout(function () { poll(ids); }, 3000);
			}).catch(function (error) {
				busy(button, false);
				toast(error.message, 'error');
				if ((error.errors || []).some(function (item) { return item.location === 'body.hash'; })) {
					return quoteAll();
				}
				paint();
			});
		}

		function loadBalances() {
			return api('GET', '/balances').then(function (data) { balances = data; }).catch(function () { balances = null; }).then(summary);
		}

		$$('input[name=method]').forEach(function (input) { on(input, 'change', summary); });

		$$('[data-weight], [data-box]').forEach(function (input) {
			on(input, 'change', function () { update([rowOf(input.closest('tr').dataset.key)], false); });
		});
		on($('.sg-bulk tbody'), 'click', function (e) {
			var button = e.target.closest('[data-remove]');
			if (button) {
				remove(rowOf(button.closest('tr').dataset.key));
			}
		});
		on($('[name=shop]'), 'change', function () { update(rows, true); });
		on($('[name=box_all]'), 'change', function (e) {
			if (e.target.value) {
				$$('[data-box]').forEach(function (selectEl) { selectEl.value = e.target.value; });
				update(rows, false);
			}
		});

		function onFocus() {
			if (!document.body.contains(root.querySelector('[data-run]'))) {
				window.removeEventListener('focus', onFocus);
				return;
			}
			loadBalances();
		}
		window.addEventListener('focus', onFocus);

		on($('[data-print]'), 'click', function (e) {
			printLabels(paid, e.currentTarget, {
				onPrinted: function () {
					toast('برچسب‌ها ساخته شد؛ بسته‌ها رو به مرکز تحویل بده.', 'success');
					go('');
				}
			});
		});

		on($('[data-run]'), 'click', function (e) { pay(e.currentTarget); });

		rows.forEach(readRow);
		paint();
		loadBalances()
			.then(function () { return upsert(rows.filter(function (row) { return row.draft.id && !row.error; })); })
			.then(createNew)
			.then(resume)
			.then(function () { return paying ? null : quoteAll(); });
	}

	function jalaliToIso(text) {
		var parts = latin(text).split(/[\/\-.]/).map(Number);
		if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2] || parts[1] > 12 || parts[2] > 31) {
			return null;
		}
		var jy = parts[0], jm = parts[1], jd = parts[2];
		function div(a, b) { return ~~(a / b); }
		function mod(a, b) { return a - ~~(a / b) * b; }
		var breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
		var gy = jy + 621, leapJ = -14, jp = breaks[0], jump = 0, n, i;
		for (i = 1; i < breaks.length; i += 1) {
			var jmBreak = breaks[i];
			jump = jmBreak - jp;
			if (jy < jmBreak) {
				break;
			}
			leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
			jp = jmBreak;
		}
		n = jy - jp;
		leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
		if (mod(jump, 33) === 4 && jump - n === 4) {
			leapJ += 1;
		}
		var leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
		var march = 20 + leapJ - leapG;
		function g2d(y, m, d) {
			var dd = div((y + div(m - 8, 6) + 100100) * 1461, 4) + div(153 * mod(m + 9, 12) + 2, 5) + d - 34840408;
			return dd - div(div(y + 100100 + div(m - 8, 6), 100) * 3, 4) + 752;
		}
		var jdn = g2d(gy, 3, march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
		var j = 4 * jdn + 139361631;
		j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
		var k = div(mod(j, 1461), 4) * 5 + 308;
		var gd = div(mod(k, 153), 5) + 1;
		var gm = mod(div(k, 153), 12) + 1;
		var gyear = div(j, 1461) - 100100 + div(8 - gm, 6);
		return gyear + '-' + (gm < 10 ? '0' : '') + gm + '-' + (gd < 10 ? '0' : '') + gd;
	}

	views.settings = function () {
		var boot = state.boot;
		var s = boot.settings;
		var account = boot.account;
		var shops = activeShops();
		var label = labelChoice();

		root.innerHTML =
			nav('more') +
			header('تنظیمات ارسال', { back: '', description: 'پیش‌فرض‌هایی که روی سفارش‌های دیجی‌کالا و ارسال دستی گذاشته می‌شن.' }) +
			'<form class="sg-stack sg-stack--lg sg-settings" novalidate>' +
			'<section class="sg-card"><header class="sg-card__head"><h2>پیش‌فرض‌های ارسال</h2></header><div class="sg-stack">' +
			(shops.length
				? field('مبدأ ارسال', '<select class="sg-input" name="default_shop_id">' + options(shops.map(function (shop) { return { id: shop.id, title: shop.title || shop.identifier }; }), s.default_shop_id, 'اولین مبدأ فعال') + '</select>', { hint: 'مبدأها در سلام‌هاب ثبت و مدیریت می‌شن.' })
				: originNotice()) +
			field('نوع بسته‌بندی (کارتن)', '<select class="sg-input" name="default_box_type_id">' + options((boot.box_types || []).filter(function (b) { return b.id !== LARGE_BOX; }), s.default_box_type_id, 'بدون پیش‌فرض') + '</select>', { hint: 'روی سفارش‌های دیجی‌کالا از قبل انتخاب می‌شه؛ هر بار می‌تونی عوضش کنی.' }) +
			field('نوع مرسوله', '<select class="sg-input" name="default_category_id">' + options(boot.categories || [], s.default_category_id, 'پیش‌فرض سلام‌گیت') + '</select>') +
			field('وزن پیش‌فرض', '<div class="sg-input-group"><input class="sg-input sg-ltr" name="default_weight" inputmode="numeric" value="' + esc(s.default_weight || '') + '"><span class="sg-input-group__suffix">گرم</span></div>', { name: 'default_weight', hint: 'دیجی‌کالا وزن سفارش رو نمی‌ده؛ این وزن روی سفارش‌ها گذاشته می‌شه و قبل از ارسال می‌تونی عوضش کنی.' }) +
			field('روش پرداخت', '<select class="sg-input" name="default_pay_method"><option value="' + PAY.WALLET + '">کیف پول باسلام</option><option value="' + PAY.VENDOR_BALANCE + '"' + (Number(s.default_pay_method) === PAY.VENDOR_BALANCE ? ' selected' : '') + '>تراز غرفه</option></select>') +
			'</div></section>' +

			'<section class="sg-card"><header class="sg-card__head"><h2>برچسب پستی</h2></header><div class="sg-stack">' +
			'<div class="sg-label-sizes">' + labelSizes(label.template) + '</div>' +
			'<label class="sg-check"><input type="checkbox" name="with_products"' + (label.with_products ? ' checked' : '') + '> لیست محصولات هم روی برچسب چاپ بشه</label>' +
			'</div></section>' +

			'<div><button type="submit" class="sg-btn sg-btn--block">ذخیرهٔ تنظیمات</button></div>' +

			'<section class="sg-card"><header class="sg-card__head"><h2>حساب باسلام</h2>' + badge('success', 'وارد شده', true) + '</header>' +
			(account
				? '<div class="sg-account"><span class="sg-account__avatar">ب</span><div><div class="sg-cell-main" dir="ltr">' + esc(account.mobile || account.name) + '</div><div class="sg-cell-sub">شناسهٔ کاربری ' + esc(faId(account.id)) + '</div></div></div>'
				: '') +
			'<div class="sg-actions"><button type="button" class="sg-btn sg-btn--outline sg-btn--sm" data-connect>ورود دوباره</button><button type="button" class="sg-btn sg-btn--danger sg-btn--sm" data-disconnect>خروج</button></div>' +
			'</section>' +

			'<section class="sg-card"><header class="sg-card__head"><h2>دربارهٔ افزونه</h2></header><dl class="sg-kvs">' +
			'<div class="sg-kv"><dt>نسخهٔ افزونه</dt><dd dir="ltr">' + esc(state.shell && state.shell.version ? state.shell.version : '—') + '</dd></div>' +
			'<div class="sg-kv"><dt>نسخهٔ برنامه</dt><dd dir="ltr">' + esc(window.SG_APP_VERSION || '—') + '</dd></div>' +
			'</dl><p class="sg-cell-sub">تنظیمات و پیوند سفارش‌ها با مرسوله‌ها فقط روی همین مرورگر ذخیره می‌شه.</p>' +
			'</section>' +
			'</form>';

		var form = $('form');
		on($('[data-connect]'), 'click', connect);
		on($('[data-disconnect]'), 'click', logout);
		on(form, 'submit', function (e) {
			e.preventDefault();
			var button = $('button[type=submit]', form);
			busy(button, true);
			saveSettings(form).then(function () {
				busy(button, false);
				toast('تنظیمات ذخیره شد.', 'success');
				return loadBoot(true);
			}).then(router).catch(function (error) {
				busy(button, false);
				toast(error.message, 'error');
			});
		});
	};

	function saveSettings(form) {
		if (num(form.default_weight.value) && weightError(num(form.default_weight.value))) {
			return Promise.reject(new Error('وزن پیش‌فرض: ' + weightError(num(form.default_weight.value))));
		}
		saveLabelChoice({
			template: (form.querySelector('input[name=template]:checked') || {}).value || 'invoice_new',
			with_products: form.with_products.checked
		});
		var body = {
			default_box_type_id: Number(form.default_box_type_id.value) || 0,
			default_category_id: Number(form.default_category_id.value) || 0,
			default_weight: num(form.default_weight.value),
			default_pay_method: Number(form.default_pay_method.value)
		};
		if (form.default_shop_id) {
			body.default_shop_id = Number(form.default_shop_id.value) || 0;
		}
		return api('POST', '/settings', body).then(function (settings) {
			state.boot.settings = settings;
			return settings;
		});
	}

	function compareVersions(a, b) {
		var left = String(a || '0').split('.').map(Number);
		var right = String(b || '0').split('.').map(Number);
		for (var i = 0; i < Math.max(left.length, right.length); i++) {
			var diff = (left[i] || 0) - (right[i] || 0);
			if (diff) {
				return diff < 0 ? -1 : 1;
			}
		}
		return 0;
	}

	var BANNER_KEY = 'salamgate_update_dismissed';

	function updateBanner() {
		var holder = document.getElementById('sg-banner');
		if (!holder || !state.shell || compareVersions(state.shell.version, CFG.LATEST_SHELL_VERSION) >= 0) {
			return;
		}
		if (localStorage.getItem(BANNER_KEY) === CFG.LATEST_SHELL_VERSION) {
			return;
		}
		holder.innerHTML = '<div class="sg-banner"><span class="sg-banner__text">نسخهٔ جدید افزونه آماده است</span>' +
			'<button type="button" class="sg-btn sg-btn--sm sg-btn--brand" data-update>دریافت</button>' +
			'<button type="button" class="sg-banner__close" data-dismiss aria-label="بستن">' + ICON.close + '</button></div>';
		on(holder.querySelector('[data-update]'), 'click', function () { openUrl(CFG.SHELL_DOWNLOAD_URL); });
		on(holder.querySelector('[data-dismiss]'), 'click', function () {
			try {
				localStorage.setItem(BANNER_KEY, CFG.LATEST_SHELL_VERSION);
			} catch (e) {}
			holder.innerHTML = '';
		});
	}

	function parseRoute() {
		var hash = location.hash.replace(/^#\/?/, '');
		var qIndex = hash.indexOf('?');
		var path = (qIndex > -1 ? hash.slice(0, qIndex) : hash).split('/').filter(Boolean);
		var query = {};
		if (qIndex > -1) {
			hash.slice(qIndex + 1).split('&').forEach(function (pair) {
				var kv = pair.split('=');
				if (kv[0]) {
					query[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
				}
			});
		}
		return { path: path, query: query };
	}

	function router() {
		var route = parseRoute();
		var name = route.path[0] || '';
		var routes = {
			'': views.orders,
			parcels: views.parcels,
			manual: views.send,
			send: views.send,
			pay: views.pay,
			parcel: views.parcel,
			bulk: views.bulk,
			settings: views.settings
		};

		window.scrollTo(0, 0);
		$$('.sg-modal-backdrop', document.body).forEach(function (el) { el.remove(); });
		if (Bridge.standalone) {
			root.innerHTML = appBar() + hint('این صفحه بخشی از افزونهٔ «ارسال سفارش‌های دیجی‌کالا» سلام‌هاب است و باید از پنل کناری کروم باز شود.', 'warning');
			return;
		}

		var needsStats = (name === 'parcels') && state.boot && state.boot.connected && state.boot.stats === null;
		loadBoot(needsStats).then(function (boot) {
			if (!boot.connected) {
				views.connect(boot.expired || state.expired);
				return;
			}
			(routes[name] || views.orders)(route);
		}).catch(function (error) {
			if (error.code === 'salamgate_token_expired') {
				return;
			}
			root.innerHTML = appBar() + '<div class="sg-stack">' + hint(esc(error.message), 'error') + '<div><button class="sg-btn sg-btn--outline" data-retry>تلاش دوباره</button></div></div>';
			on($('[data-retry]'), 'click', function () { router(); });
		});
	}

	window.addEventListener('hashchange', router);

	if (!Bridge.standalone) {
		Bridge.hello().then(function (hello) {
			state.shell = hello || null;
			updateBanner();
		}).catch(function () {});
	}

	router();
})();
