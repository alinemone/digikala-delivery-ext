(function () {
	'use strict';

	var CFG = window.SG_APP_CONFIG;
	var Bridge = window.SGBridge;
	var DK = window.SGDigikala;

	var SETTINGS_KEY = 'salamgate_settings';
	var CACHE_PREFIX = 'salamgate_cache_';
	var DAY_MS = 86400000;
	var BULK_LIMIT = 100;
	var LARGE_BOX = 37;
	var MAX_DIMENSION = 100;
	var PAY = { ORDER_BALANCE: 19, VENDOR_BALANCE: 20, WALLET: 21 };
	var LABEL_TEMPLATES = ['invoice', 'invoice_new', 'summary', 'label_10x15', 'barcode'];

	var MARKET = 'digikala';

	var DEFAULTS = {
		default_shop_id: 0,
		default_box_type_id: 0,
		default_category_id: 0,
		default_pay_method: PAY.WALLET,
		default_weight: 0
	};

	function readJson(key, fallback) {
		try {
			var value = JSON.parse(localStorage.getItem(key) || 'null');
			return value === null ? fallback : value;
		} catch (e) {
			return fallback;
		}
	}

	function writeJson(key, value) {
		try {
			localStorage.setItem(key, JSON.stringify(value));
		} catch (e) {}
	}

	function settings() {
		var saved = readJson(SETTINGS_KEY, {});
		var all = {};
		Object.keys(DEFAULTS).forEach(function (key) {
			all[key] = saved[key] !== undefined ? saved[key] : DEFAULTS[key];
		});
		return all;
	}

	function updateSettings(values) {
		var current = settings();
		Object.keys(DEFAULTS).forEach(function (key) {
			if (!(key in values)) {
				return;
			}
			var value = values[key];
			current[key] = typeof DEFAULTS[key] === 'number' ? Math.max(0, parseInt(value, 10) || 0) : String(value === null || value === undefined ? '' : value);
		});
		writeJson(SETTINGS_KEY, current);
		return current;
	}

	function apiError(message, status, code, errors) {
		var error = new Error(message);
		error.status = status;
		error.code = code || 'salamgate_api';
		error.errors = errors || [];
		return error;
	}

	function statusMessage(status) {
		return {
			401: 'دسترسی منقضی شده است؛ دوباره با باسلام وارد شوید.',
			403: 'این حساب به این بخش دسترسی ندارد.',
			404: 'مورد درخواستی پیدا نشد.',
			429: 'درخواست قبلی هنوز در حال انجام است؛ چند لحظه بعد دوباره تلاش کنید.',
			503: 'سرویس پست در دسترس نیست؛ کمی بعد دوباره تلاش کنید.'
		}[status] || 'خطای غیرمنتظره (' + status + ')';
	}

	function toError(status, body) {
		var message = '';
		var fields = [];
		if (body && typeof body === 'object') {
			if (Array.isArray(body.errors)) {
				body.errors.forEach(function (item) {
					fields.push({
						location: item && item.location !== undefined ? [].concat(item.location).join('.') : '',
						message: item && item.message ? String(item.message) : ''
					});
				});
			}
			if (body.detail !== undefined) {
				var detail = body.detail;
				if (typeof detail === 'string') {
					message = detail;
				} else if (detail && !Array.isArray(detail) && detail.message) {
					message = String(detail.message);
				} else if (Array.isArray(detail)) {
					detail.forEach(function (item) {
						fields.push({
							location: item && item.loc ? [].concat(item.loc).join('.') : '',
							message: item && item.msg ? String(item.msg) : ''
						});
					});
				}
			}
			if (!message && body.message) {
				message = String(body.message);
			}
			if (!message && body.error_description) {
				message = String(body.error_description);
			}
		}
		if (fields.length && (!message || status === 422 || message.indexOf('The given data') === 0)) {
			message = fields[0].message;
		}
		return apiError(message || statusMessage(status), status, 'salamgate_api', fields);
	}

	function expired() {
		return apiError('نشست ورود با باسلام منقضی شده؛ دوباره وارد شو.', 401, 'salamgate_token_expired');
	}

	function call(method, path, options) {
		options = options || {};
		var auth = options.auth !== false;
		return Bridge.salamgate(method, path, options.query, options.body, auth).then(function (response) {
			if (auth && response.status === 401) {
				throw expired();
			}
			if (response.status >= 200 && response.status < 300) {
				return response.data === null || response.data === undefined ? {} : response.data;
			}
			throw toError(response.status, response.data);
		}, function (error) {
			if (error.code === 'no_shell') {
				throw apiError(error.message, 0, 'no_shell');
			}
			throw apiError('ارتباط با سرور برقرار نشد: ' + error.message, 502, 'salamgate_http');
		});
	}

	function cachedCall(name, fetch) {
		var saved = readJson(CACHE_PREFIX + name, null);
		if (saved && saved.at > Date.now() - DAY_MS && saved.value && (!Array.isArray(saved.value) || saved.value.length)) {
			return Promise.resolve(saved.value);
		}
		return fetch().then(function (value) {
			if (value && (!Array.isArray(value) || value.length)) {
				writeJson(CACHE_PREFIX + name, { at: Date.now(), value: value });
			}
			return value;
		});
	}

	function ints(value) {
		var list = Array.isArray(value) ? value : String(value === null || value === undefined ? '' : value).split(',');
		var seen = {};
		return list.map(function (item) { return Math.abs(parseInt(item, 10)) || 0; }).filter(function (item) {
			if (!item || seen[item]) {
				return false;
			}
			seen[item] = true;
			return true;
		});
	}

	function strings(value) {
		return (Array.isArray(value) ? value : String(value).split(',')).map(function (item) { return String(item).trim(); }).filter(Boolean);
	}

	function compareTitle(a, b) {
		return a.title < b.title ? -1 : (a.title > b.title ? 1 : 0);
	}

	var locationsPromise = null;

	function locations() {
		if (!locationsPromise) {
			locationsPromise = cachedCall('locations', function () {
				return call('GET', '/v1/locations', { auth: false }).then(function (raw) {
					return (Array.isArray(raw) ? raw : (raw.data || [])).map(function (province) {
						return {
							id: Number(province.id),
							title: String(province.title),
							children: (province.children || []).map(function (city) {
								return { id: Number(city.id), title: String(city.title) };
							}).sort(compareTitle)
						};
					}).sort(compareTitle);
				});
			}).catch(function (error) {
				locationsPromise = null;
				throw error;
			});
		}
		return locationsPromise;
	}

	function digikalaInfo(parcel) {
		if (!parcel || !parcel.external_id) {
			return parcel;
		}
		DK.link(parcel.external_id, parcel.id);
		var saved = DK.linkOf(parcel.external_id) || {};
		var order = DK.cached(parcel.external_id);
		parcel.digikala = {
			shipment_id: String(parcel.external_id),
			order_id: saved.order_id || (order && order.order_id) || null
		};
		return parcel;
	}

	function parcelsList(query) {
		return call('GET', '/v1/parcels', { query: query }).then(function (list) {
			list.data = (list.data || []).map(digikalaInfo);
			return list;
		});
	}

	function parcelSummary(id) {
		return parcelsList({ ids: [id], market_name: [MARKET], per_page: 1 }).then(function (list) {
			if (!list.data || !list.data[0]) {
				throw apiError('مرسوله پیدا نشد.', 404);
			}
			return list.data[0];
		});
	}

	function dimensionsError(draft) {
		if (!draft.packaging || Number(draft.packaging.box_type_id) !== LARGE_BOX) {
			return '';
		}
		var dimensions = draft.packaging.dimensions || {};
		var keys = ['length', 'width', 'height'];
		for (var i = 0; i < keys.length; i++) {
			var side = parseInt(dimensions[keys[i]], 10) || 0;
			if (side <= 0) {
				return 'طول، عرض و ارتفاع کارتن بزرگتر از سایز ۹ را وارد کنید.';
			}
			if (side > MAX_DIMENSION) {
				return 'هر بُعد کارتن حداکثر ' + MAX_DIMENSION + ' سانتی‌متر می‌تواند باشد.';
			}
		}
		return '';
	}

	function toNumberOrNull(value) {
		return value === null || value === undefined || value === '' ? null : Number(value);
	}

	function toUpsertBody(draft) {
		var receiver = draft.receiver || {};
		var parcel = draft.parcel || {};
		var packaging = draft.packaging || {};
		var body = {
			parcel: {
				value: parseInt(parcel.value, 10) || 0,
				weight: parseInt(parcel.weight, 10) || 0,
				is_liquid: !!parcel.is_liquid,
				is_fragile: !!parcel.is_fragile,
				non_standard: !!parcel.non_standard,
				provider_shop_id: parseInt(parcel.provider_shop_id, 10) || 0,
				category_id: parcel.category_id ? parseInt(parcel.category_id, 10) : null
			},
			packaging: {
				box_type_id: parseInt(packaging.box_type_id, 10) || 0,
				dimensions: null
			},
			receiver: {
				name: String(receiver.name || ''),
				mobile: DK.normalizeMobile(receiver.mobile),
				address: String(receiver.address || ''),
				city_id: parseInt(receiver.city_id, 10) || 0,
				postal_code: DK.digits(receiver.postal_code),
				latitude: toNumberOrNull(receiver.latitude),
				longitude: toNumberOrNull(receiver.longitude)
			},
			items: []
		};
		if (body.receiver.latitude === null || body.receiver.longitude === null) {
			body.receiver.latitude = null;
			body.receiver.longitude = null;
		}
		if (packaging.dimensions) {
			body.packaging.dimensions = {
				width: parseInt(packaging.dimensions.width, 10) || 0,
				length: parseInt(packaging.dimensions.length, 10) || 0,
				height: parseInt(packaging.dimensions.height, 10) || 0
			};
		}
		(draft.items || []).forEach(function (item) {
			var net = parseInt(item.net_weight, 10) || 0;
			var row = {
				title: String(item.title || ''),
				price: parseInt(item.price, 10) || 0,
				quantity: Math.max(1, parseInt(item.quantity, 10) || 0),
				net_weight: net,
				packaged_weight: Math.max(net, parseInt(item.packaged_weight, 10) || 0)
			};
			['sku', 'external_id', 'product_id', 'variation_id', 'image_id'].forEach(function (key) {
				if (item[key] !== undefined && item[key] !== null && item[key] !== '') {
					row[key] = key === 'sku' ? String(item[key]) : parseInt(item[key], 10);
				}
			});
			body.items.push(row);
		});
		if (draft.external_id) {
			body.external_id = Number(draft.external_id);
		} else if (draft.id) {
			body.id = Number(draft.id);
		}
		return body;
	}

	function linkDraft(draft, parcelId) {
		if (draft.external_id && parcelId) {
			DK.link(draft.external_id, parcelId, draft.digikala ? draft.digikala.order_id : null);
		}
	}

	function bulkLimitError() {
		return apiError('هر بار حداکثر ' + BULK_LIMIT.toLocaleString('fa-IR') + ' مرسوله می‌شه با هم فرستاد.', 422, 'salamgate_bulk');
	}

	var profile = null;

	function account() {
		if (profile) {
			return Promise.resolve(profile);
		}
		return call('GET', '/v1/users/profile').then(function (data) {
			profile = {
				id: Number(data.id),
				name: data.mobile || '',
				mobile: data.mobile || '',
				avatar: '',
				vendor: null
			};
			return profile;
		});
	}

	function bootstrap() {
		var data = {
			connected: false,
			expired: false,
			settings: settings(),
			account: null,
			user_id: null,
			stats: null,
			shops: [],
			box_types: [],
			categories: [],
			errors: []
		};
		return Promise.all([
			Bridge.session(),
			cachedCall('box_types', function () { return call('GET', '/v1/parcels/box-types', { auth: false }); }).catch(function () { return []; })
		]).then(function (results) {
			data.connected = !!(results[0] && results[0].loggedIn);
			data.box_types = results[1] || [];
			if (!data.connected) {
				return data;
			}
			return account().then(function (me) {
				data.account = me;
				data.user_id = me.id;
				return Promise.all([
					call('GET', '/v1/shops', { query: { per_page: 30 } }).catch(function (error) { return error; }),
					cachedCall('categories', function () { return call('GET', '/v1/providers/' + CFG.PROVIDER_POST + '/categories'); }).catch(function () { return []; }),
					call('GET', '/v1/users/' + me.id + '/stats').catch(function () { return null; })
				]);
			}).then(function (parts) {
				var shops = parts[0];
				if (shops instanceof Error) {
					if (shops.code === 'salamgate_token_expired') {
						throw shops;
					}
					data.errors.push(shops.message);
				} else {
					data.shops = shops.data || [];
					var defaultShop = Number(data.settings.default_shop_id);
					if (defaultShop && !data.shops.some(function (shop) { return Number(shop.id) === defaultShop; })) {
						data.settings = updateSettings({ default_shop_id: 0 });
						data.errors.push('فروشگاه مبدأ پیش‌فرض متعلق به این حساب باسلام نبود و از تنظیمات برداشته شد؛ اگه لازمه از تنظیمات دوباره انتخابش کن.');
					}
				}
				data.categories = parts[1] || [];
				data.stats = parts[2] && parts[2].stats ? parts[2].stats : null;
				return data;
			}).catch(function (error) {
				if (error.code === 'salamgate_token_expired') {
					profile = null;
					data.connected = false;
					data.expired = true;
					return data;
				}
				data.errors.push(error.message);
				return data;
			});
		});
	}

	function upsertParcel(draft) {
		draft = draft || {};
		var dimensions = dimensionsError(draft);
		if (dimensions) {
			return Promise.reject(apiError(dimensions, 422, 'salamgate_api', [{ location: 'body.packaging.dimensions', message: dimensions }]));
		}
		return call('POST', '/v1/markets/' + MARKET + '/parcels', { body: toUpsertBody(draft) }).then(function (result) {
			linkDraft(draft, result.parcel_id);
			return result;
		});
	}

	function createParcels(body) {
		var drafts = (body && body.drafts) || [];
		if (!drafts.length || drafts.length > BULK_LIMIT) {
			return Promise.reject(bulkLimitError());
		}
		var bodies = drafts.map(function (draft) {
			var copy = JSON.parse(JSON.stringify(draft));
			delete copy.id;
			var upsert = toUpsertBody(copy);
			upsert.market_name = MARKET;
			return upsert;
		});
		return call('POST', '/v1/parcels', { body: { parcels: bodies } }).then(function (result) {
			(result || []).forEach(function (created, index) {
				linkDraft(drafts[index], created.parcel_id);
			});
			return { parcels: result };
		});
	}

	function patchParcels(body) {
		var patches = ((body && body.parcels) || []).map(function (patch) {
			var row = { id: Math.abs(parseInt(patch.id, 10)) || 0 };
			if (patch.weight !== undefined) {
				row.weight = Math.abs(parseInt(patch.weight, 10)) || 0;
			}
			if (patch.box_type_id !== undefined) {
				row.packaging = { box_type_id: Math.abs(parseInt(patch.box_type_id, 10)) || 0, dimensions: null };
			}
			return row;
		});
		if (!patches.length || patches.length > BULK_LIMIT) {
			return Promise.reject(bulkLimitError());
		}
		return call('PATCH', '/v1/parcels', { body: { parcels: patches } });
	}

	function parcelsQuery(query) {
		var out = {
			per_page: Math.min(30, Math.max(1, parseInt(query.per_page, 10) || 20)),
			cursor: query.cursor || undefined,
			market_name: [MARKET]
		};
		['status', 'ids', 'external_ids'].forEach(function (key) {
			if (query[key] !== undefined && query[key] !== null && query[key] !== '') {
				out[key] = strings(query[key]);
			}
		});
		['tracking_code', 'provider_tracking_code'].forEach(function (key) {
			if (query[key]) {
				out[key] = String(query[key]).trim();
			}
		});
		return out;
	}

	function generateLabel(body) {
		var filter = {};
		var ids = ints(body.parcel_ids || []);
		if (ids.length) {
			filter.parcel_ids = ids;
		} else {
			var pattern = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/;
			if (!pattern.test(body.start_date || '') || !pattern.test(body.end_date || '')) {
				return Promise.reject(apiError('مرسوله‌ها یا بازهٔ تاریخ را انتخاب کنید.', 422, 'salamgate_label'));
			}
			filter.start_date = body.start_date;
			filter.end_date = body.end_date;
			var markets = (body.market_names || []).filter(function (name) { return /^[a-z_]{2,20}$/.test(name); });
			filter.market_names = markets.length ? markets : [MARKET];
		}
		var template = LABEL_TEMPLATES.indexOf(body.template) > -1 ? body.template : 'invoice_new';
		return call('POST', '/v1/parcels/generate-label', {
			query: { template: template, with_products: body.with_products ? 'true' : 'false' },
			body: filter
		});
	}

	function digikalaOrders(query) {
		return DK.fetchOrders(query.status || '', parseInt(query.page, 10) || 1).then(function (result) {
			var ids = result.items.map(function (order) { return DK.numericId(order.shipment_id) || DK.numericId(order.order_id); }).filter(Boolean);
			var chunks = [];
			for (var i = 0; i < ids.length; i += 30) {
				chunks.push(ids.slice(i, i + 30));
			}
			return Promise.all(chunks.map(function (chunk) {
				return call('GET', '/v1/parcels', { query: { market_name: [MARKET], external_ids: chunk, per_page: 30 } })
					.then(function (list) { return list.data || []; })
					.catch(function (error) {
						if (error.code === 'salamgate_token_expired') {
							throw error;
						}
						return null;
					});
			})).then(function (lists) {
				var live = {};
				var known = lists.every(function (list) { return list !== null; });
				lists.forEach(function (list) {
					(list || []).forEach(function (parcel) {
						digikalaInfo(parcel);
						live[String(parcel.external_id)] = parcel;
					});
				});
				result.data = result.items.map(function (order) {
					var key = String(DK.numericId(order.shipment_id) || DK.numericId(order.order_id) || order.shipment_id);
					var parcel = live[key] || null;
					var saved = DK.linkOf(key);
					if (parcel) {
						DK.link(key, parcel.id, order.order_id);
					} else if (saved && known) {
						DK.unlink(key);
						saved = null;
					}
					return { order: order, parcel: parcel, linked: saved ? saved.parcel_id : null };
				});
				delete result.items;
				return result;
			});
		});
	}

	function digikalaDraft(shipmentId) {
		return DK.find(shipmentId).then(function (order) {
			if (!order) {
				throw apiError('این سفارش دیجی‌کالا دیگه در دسترس نیست؛ از فهرست سفارش‌ها دوباره بازش کن.', 404, 'digikala_missing');
			}
			return digikalaDraftOf(order);
		});
	}

	function digikalaDraftOf(order) {
		return locations().then(function (tree) {
			var draft = DK.fromDigikalaOrder(order, tree, settings());
			var externalId = draft.external_id;
			if (!externalId) {
				return { draft: draft, order: order, parcel: null };
			}
			return call('GET', '/v1/parcels', { query: { market_name: [MARKET], external_ids: [externalId], per_page: 1 } }).then(function (list) {
				var parcel = list.data && list.data[0] ? digikalaInfo(list.data[0]) : null;
				if (parcel) {
					DK.link(externalId, parcel.id, order.order_id);
				}
				return { draft: draft, order: order, parcel: parcel };
			});
		});
	}

	function routeMatch(pattern, path) {
		var match = pattern.exec(path);
		return match ? match.slice(1) : null;
	}

	var routes = [
		['GET', /^\/bootstrap$/, function () { return bootstrap(); }],
		['POST', /^\/settings$/, function (m, body) { return Promise.resolve(updateSettings(body || {})); }],
		['GET', /^\/locations$/, function () { return locations(); }],
		['GET', /^\/parcels$/, function (m, body, query) { return parcelsList(parcelsQuery(query || {})); }],
		['POST', /^\/parcels$/, function (m, body) { return upsertParcel(body); }],
		['POST', /^\/parcels\/bulk$/, function (m, body) { return createParcels(body); }],
		['PATCH', /^\/parcels\/bulk$/, function (m, body) { return patchParcels(body); }],
		['POST', /^\/parcels\/quotes$/, function (m, body) {
			return call('POST', '/v1/parcels/quotes', { body: { parcel_ids: ints(body.parcel_ids) } });
		}],
		['PUT', /^\/parcels\/quotes$/, function (m, body) {
			return call('PUT', '/v1/parcels/quotes', { body: { parcel_ids: ints(body.parcel_ids), hash: String(body.hash || '') } });
		}],
		['POST', /^\/parcels\/payments$/, function (m, body) {
			return call('POST', '/v1/parcels/payments', { body: { parcel_ids: ints(body.parcel_ids), method: Math.abs(parseInt(body.method, 10)) || 0 } });
		}],
		['GET', /^\/parcels\/payments$/, function (m, body, query) {
			return call('GET', '/v1/parcels/payments', { query: { parcel_ids: ints(query.parcel_ids) } });
		}],
		['GET', /^\/parcels\/(\d+)$/, function (m) { return parcelSummary(Number(m[0])); }],
		['GET', /^\/parcels\/(\d+)\/quotes$/, function (m) { return call('GET', '/v1/parcels/' + m[0] + '/quotes'); }],
		['PUT', /^\/parcels\/(\d+)\/quotes$/, function (m, body) { return call('PUT', '/v1/parcels/' + m[0] + '/quotes', { body: { hash: String(body.hash || '') } }); }],
		['POST', /^\/parcels\/(\d+)\/pay$/, function (m, body) {
			return call('POST', '/v1/parcels/' + m[0] + '/pay', { body: { method: Math.abs(parseInt(body.method, 10)) || 0 } });
		}],
		['POST', /^\/parcels\/(\d+)\/cancel$/, function (m) { return call('POST', '/v1/parcels/' + m[0] + '/cancel'); }],
		['POST', /^\/parcels\/(\d+)\/ready-to-collect$/, function (m) {
			return call('POST', '/v1/parcels/ready-to-collect', { body: { parcel_id: Number(m[0]) } });
		}],
		['GET', /^\/parcels\/(\d+)\/track$/, function (m) { return call('GET', '/v1/parcels/' + m[0] + '/track'); }],
		['POST', /^\/labels$/, function (m, body) { return generateLabel(body || {}); }],
		['GET', /^\/labels\/latest$/, function () { return call('GET', '/v1/parcels/generate-label'); }],
		['GET', /^\/labels\/(\d+)$/, function (m) { return call('GET', '/v1/parcels/generate-label', { query: { request_id: Number(m[0]) } }); }],
		['GET', /^\/balances$/, function () {
			return Promise.resolve({ wallet: null, vendor: null, charge_url: CFG.WALLET_CHARGE_URL });
		}],
		['GET', /^\/digikala\/orders$/, function (m, body, query) { return digikalaOrders(query || {}); }],
		['GET', /^\/drafts\/digikala\/([\w-]+)$/, function (m) { return digikalaDraft(m[0]); }]
	];

	function request(method, path, body, query) {
		for (var i = 0; i < routes.length; i++) {
			if (routes[i][0] !== method) {
				continue;
			}
			var match = routeMatch(routes[i][1], path);
			if (match) {
				try {
					return Promise.resolve(routes[i][2](match, body || {}, query || {}));
				} catch (error) {
					return Promise.reject(error);
				}
			}
		}
		return Promise.reject(apiError('مسیر پشتیبانی نمی‌شود: ' + method + ' ' + path, 404, 'no_route'));
	}

	window.SGBackend = {
		request: request,
		settings: settings,
		forgetAccount: function () { profile = null; },
		PAY: PAY
	};
})();
