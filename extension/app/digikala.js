(function () {
	'use strict';

	var CFG = window.SG_APP_CONFIG;
	var MIN_PRICE = 10000;
	var CACHE_KEY = 'salamgate_dk_orders';
	var LINKS_KEY = 'salamgate_dk_links';

	var STATUSES = [
		{ id: 'pending', title: 'در انتظار پردازش' },
		{ id: 'processing', title: 'در حال پردازش' },
		{ id: 'processed', title: 'پردازش‌شده' },
		{ id: 'edited', title: 'ویرایش‌شده' },
		{ id: 'awaited_drop_off', title: 'در انتظار تحویل به پست' },
		{ id: 'delayed_drop_off', title: 'تحویل با تأخیر' },
		{ id: 'rejected', title: 'ردشده' }
	];
	var TO_SHIP = ['pending', 'processing'];

	function pick(source, keys) {
		if (!source || typeof source !== 'object') {
			return undefined;
		}
		for (var i = 0; i < keys.length; i++) {
			var value = source[keys[i]];
			if (value !== undefined && value !== null && value !== '') {
				return value;
			}
		}
		return undefined;
	}

	function text(value) {
		if (value === undefined || value === null) {
			return '';
		}
		if (typeof value === 'object') {
			return text(pick(value, ['text_fa', 'title_fa', 'title', 'name', 'value', 'text']));
		}
		return String(value).trim();
	}

	function digits(value) {
		return String(value === undefined || value === null ? '' : value)
			.replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
			.replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
			.replace(/\D+/g, '');
	}

	function normalizeMobile(value) {
		var mobile = digits(value);
		if (mobile.indexOf('0098') === 0) {
			mobile = '0' + mobile.slice(4);
		} else if (mobile.indexOf('98') === 0 && mobile.length === 12) {
			mobile = '0' + mobile.slice(2);
		} else if (mobile.length === 10 && mobile[0] === '9') {
			mobile = '0' + mobile;
		} else if (mobile.length > 11 && /9\d{9}$/.test(mobile)) {
			mobile = '0' + mobile.match(/9\d{9}$/)[0];
		}
		return mobile;
	}

	function normalizeName(value) {
		return String(value === undefined || value === null ? '' : value)
			.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه').replace(/[أإآ]/g, 'ا')
			.replace(/‌/g, '').replace(/استان/g, '').replace(/^\s*شهر\s+/, '')
			.replace(/[\s\-_]/g, '').toLowerCase();
	}

	function same(a, b) {
		var left = normalizeName(a);
		return left !== '' && left === normalizeName(b);
	}

	function matchLocation(tree, state, city) {
		var result = { province_id: 0, city_id: 0 };
		if (!tree || !tree.length) {
			return result;
		}
		var province = null;
		tree.some(function (candidate) {
			if (state && same(candidate.title, state)) {
				province = candidate;
				return true;
			}
			return false;
		});
		var provinces = province ? [province] : tree;
		var found = null;
		if (String(city || '').trim()) {
			provinces.some(function (candidate) {
				return candidate.children.some(function (child) {
					if (same(child.title, city)) {
						found = { province_id: candidate.id, city_id: child.id };
						return true;
					}
					return false;
				});
			});
		}
		if (found) {
			return found;
		}
		if (province) {
			result.province_id = province.id;
		}
		return result;
	}

	function isCancelledStatus(value) {
		var status = text(value).toLowerCase();
		if (!status || /^(not|no|none|false|0|rejected)/.test(status)) {
			return false;
		}
		return /cancel|لغو/.test(status) || value === true;
	}

	function normalizeVariant(raw) {
		return {
			image_url: text(pick(raw, ['image_url', 'imageUrl', 'image'])),
			title: text(pick(raw, ['title', 'title_fa', 'product_title', 'productTitle'])),
			theme: text(pick(raw, ['theme', 'color', 'theme_title'])),
			size: text(pick(raw, ['size', 'size_title'])),
			product_id: pick(raw, ['productId', 'product_id']) || null,
			variant_id: pick(raw, ['variantId', 'variant_id']) || null,
			count: Math.max(0, parseInt(digits(pick(raw, ['count', 'quantity'])), 10) || 0),
			price: parseInt(digits(pick(raw, ['price', 'unit_price', 'unitPrice'])), 10) || 0,
			order_item_id: pick(raw, ['orderItemId', 'order_item_id']) || null,
			cancelled: isCancelledStatus(pick(raw, ['cancellation_status', 'cancellationStatus']))
		};
	}

	function normalizeOrder(raw) {
		var address = pick(raw, ['address', 'shipping_address']) || {};
		var status = pick(raw, ['status']);
		var statusObj = status && typeof status === 'object'
			? { text: text(status.text || status.value || status.code), text_fa: text(status.text_fa || status.title), level: text(status.level) }
			: { text: text(status), text_fa: '', level: '' };
		var shipmentId = pick(raw, ['shipmentId', 'shipment_id']);
		var orderId = pick(raw, ['orderId', 'order_id', 'id']);
		return {
			order_id: orderId !== undefined ? String(orderId) : '',
			shipment_id: shipmentId !== undefined ? String(shipmentId) : (orderId !== undefined ? String(orderId) : ''),
			order_date: text(pick(raw, ['orderDate', 'order_date', 'created_at'])),
			promise_date: text(pick(raw, ['promiseDate', 'promise_date'])),
			post_promise_date: text(pick(raw, ['postPromiseDate', 'post_promise_date'])),
			address: {
				state: text(pick(address, ['state', 'province', 'state_name'])),
				city: text(pick(address, ['city', 'city_name'])),
				district: text(pick(address, ['district', 'district_name']))
			},
			shipping_provider: text(pick(raw, ['shippingProvider', 'shipping_provider'])),
			tracking_code: text(pick(raw, ['trackingCode', 'tracking_code'])),
			tracking_code_status: text(pick(raw, ['trackingCodeStatus', 'tracking_code_status'])),
			item_count: parseInt(digits(pick(raw, ['itemCount', 'item_count'])), 10) || 0,
			shipping_cost: parseInt(digits(pick(raw, ['shippingCost', 'shipping_cost'])), 10) || 0,
			status: statusObj,
			is_cancelled: !!pick(raw, ['isCancelled', 'is_cancelled']),
			edited: !!pick(raw, ['edited', 'is_edited']),
			variants: (pick(raw, ['variants', 'items']) || []).map(normalizeVariant),
			customer_name: text(pick(raw, ['customer_name', 'customerName'])),
			customer_address: text(pick(raw, ['customer_address', 'customerAddress'])),
			customer_postal_code: text(pick(raw, ['customer_postal_code', 'customerPostalCode'])),
			customer_phone_number: text(pick(raw, ['customer_phone_number', 'customerPhoneNumber', 'customer_mobile']))
		};
	}

	function variantTitle(variant) {
		return [variant.title, variant.theme, variant.size].filter(Boolean).join(' - ');
	}

	function numericId(value) {
		var id = digits(value);
		return id && id.length < 16 ? Number(id) : null;
	}

	function fromDigikalaOrder(order, tree, settings) {
		var location = matchLocation(tree, order.address.state, order.address.city);
		var mobile = normalizeMobile(order.customer_phone_number);
		var postal = digits(order.customer_postal_code);
		var draft = {
			source: 'digikala',
			market: 'digikala',
			external_id: numericId(order.shipment_id) || numericId(order.order_id),
			digikala: { order_id: order.order_id, shipment_id: order.shipment_id },
			receiver: {
				name: order.customer_name,
				mobile: /^09\d{9}$/.test(mobile) ? mobile : '',
				address: order.customer_address,
				postal_code: postal.length === 10 ? postal : '',
				province_id: location.province_id,
				city_id: location.city_id,
				latitude: null,
				longitude: null
			},
			parcel: {
				weight: Number(settings.default_weight) || 0,
				value: 0,
				is_liquid: false,
				is_fragile: false,
				non_standard: false,
				provider_shop_id: Number(settings.default_shop_id) || 0,
				category_id: Number(settings.default_category_id) || null
			},
			packaging: { box_type_id: Number(settings.default_box_type_id) || 0, dimensions: null },
			items: []
		};
		var value = 0;
		order.variants.filter(function (variant) { return !variant.cancelled && variant.count > 0; }).forEach(function (variant) {
			var unit = variant.price;
			value += unit * variant.count;
			draft.items.push({
				title: variantTitle(variant) || 'کالای دیجی‌کالا',
				price: Math.max(MIN_PRICE, unit),
				quantity: variant.count,
				net_weight: 0,
				packaged_weight: 0,
				external_id: numericId(variant.order_item_id),
				image_url: variant.image_url
			});
		});
		draft.parcel.value = value ? Math.max(MIN_PRICE, value) : 0;
		return draft;
	}

	function readJson(storage, key, fallback) {
		try {
			var value = JSON.parse(storage.getItem(key) || 'null');
			return value === null ? fallback : value;
		} catch (e) {
			return fallback;
		}
	}

	function writeJson(storage, key, value) {
		try {
			storage.setItem(key, JSON.stringify(value));
		} catch (e) {}
	}

	var CACHE_LIMIT = 300;
	var CACHE_TTL_MS = 7 * 86400000;
	var cache = readJson(localStorage, CACHE_KEY, {});

	function remember(orders) {
		var now = Date.now();
		orders.forEach(function (order) {
			if (order.shipment_id) {
				cache[order.shipment_id] = { at: now, order: order };
			}
		});
		var keys = Object.keys(cache).filter(function (key) {
			return cache[key] && cache[key].order && cache[key].at > now - CACHE_TTL_MS;
		}).sort(function (a, b) { return cache[b].at - cache[a].at; });
		var kept = {};
		keys.slice(0, CACHE_LIMIT).forEach(function (key) { kept[key] = cache[key]; });
		cache = kept;
		writeJson(localStorage, CACHE_KEY, cache);
	}

	function cached(shipmentId) {
		var entry = cache[String(shipmentId)];
		return entry && entry.order ? entry.order : null;
	}

	function find(shipmentId) {
		var known = cached(shipmentId);
		if (known) {
			return Promise.resolve(known);
		}
		return TO_SHIP.reduce(function (chain, status) {
			return chain.then(function (found) {
				return found || fetchOrders(status, 1).then(function () { return cached(shipmentId); });
			});
		}, Promise.resolve(null));
	}

	function links() {
		return readJson(localStorage, LINKS_KEY, {});
	}

	function link(shipmentId, parcelId, orderId) {
		if (!shipmentId || !parcelId) {
			return;
		}
		var all = links();
		var key = String(shipmentId);
		all[key] = { parcel_id: Number(parcelId), order_id: orderId || (all[key] && all[key].order_id) || null, at: Date.now() };
		writeJson(localStorage, LINKS_KEY, all);
	}

	function linkOf(shipmentId) {
		return links()[String(shipmentId)] || null;
	}

	function unlink(shipmentId) {
		var all = links();
		delete all[String(shipmentId)];
		writeJson(localStorage, LINKS_KEY, all);
	}

	function loggedOut() {
		var error = new Error('برای خواندن سفارش‌ها وارد پنل فروشندگی دیجی‌کالا شوید.');
		error.code = 'digikala_logged_out';
		error.status = 401;
		return error;
	}

	function fetchOrders(status, page) {
		var query = {
			page: page || 1,
			size: Math.min(50, CFG.DIGIKALA_PAGE_SIZE || 50),
			sort: 'order_date',
			order: 'desc'
		};
		if (status) {
			query['search[status]'] = status;
		}
		return window.SGBridge.digikala(CFG.DIGIKALA_ORDERS_PATH, query).then(function (response) {
			if (response.status === 401) {
				throw loggedOut();
			}
			var body = response.data || {};
			if (response.status < 200 || response.status >= 300 || (body.status && body.status !== 'ok')) {
				var message = text(pick(body, ['message', 'error'])) || text(pick(body.data || {}, ['message', 'error']));
				var error = new Error(message || 'دریافت سفارش‌ها از دیجی‌کالا انجام نشد (' + response.status + ').');
				error.status = response.status;
				error.code = 'digikala_error';
				throw error;
			}
			var data = body.data || body;
			var pager = data.pager || {};
			var items = (data.items || []).map(normalizeOrder);
			remember(items);
			return {
				items: items,
				pager: {
					page: Number(pager.page) || query.page,
					total_pages: Number(pager.total_pages || pager.totalPages) || 1,
					total_rows: Number(pager.total_rows || pager.totalRows) || items.length
				}
			};
		}, function (error) {
			error.code = error.code || 'digikala_error';
			throw error;
		});
	}

	window.SGDigikala = {
		STATUSES: STATUSES,
		TO_SHIP: TO_SHIP,
		MIN_PRICE: MIN_PRICE,
		fetchOrders: fetchOrders,
		normalizeOrder: normalizeOrder,
		fromDigikalaOrder: fromDigikalaOrder,
		matchLocation: matchLocation,
		normalizeMobile: normalizeMobile,
		digits: digits,
		variantTitle: variantTitle,
		numericId: numericId,
		cached: cached,
		find: find,
		remember: remember,
		links: links,
		link: link,
		linkOf: linkOf,
		unlink: unlink
	};
})();
