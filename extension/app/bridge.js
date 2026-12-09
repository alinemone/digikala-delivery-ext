(function () {
	'use strict';

	var TIMEOUT_MS = 90000;
	var pending = {};
	var counter = 0;
	var standalone = window.parent === window;

	function bridgeError(message, code) {
		var error = new Error(message);
		error.code = code || 'bridge';
		return error;
	}

	window.addEventListener('message', function (event) {
		if (standalone || event.source !== window.parent) {
			return;
		}
		var message = event.data || {};
		if (message.sg !== 'response' || !pending[message.id]) {
			return;
		}
		var entry = pending[message.id];
		delete pending[message.id];
		clearTimeout(entry.timer);
		if (message.ok) {
			entry.resolve(message.result);
		} else {
			var error = message.error || {};
			entry.reject(bridgeError(error.message || 'خطای افزونه', error.code));
		}
	});

	function call(method, params) {
		if (standalone) {
			return Promise.reject(bridgeError('سلام‌گیت را از پنل کناری افزونه باز کن.', 'no_shell'));
		}
		counter += 1;
		var id = 'r' + Date.now().toString(36) + counter;
		return new Promise(function (resolve, reject) {
			pending[id] = {
				resolve: resolve,
				reject: reject,
				timer: setTimeout(function () {
					delete pending[id];
					reject(bridgeError('پاسخی از افزونه نرسید؛ دوباره تلاش کن.', 'timeout'));
				}, TIMEOUT_MS)
			};
			window.parent.postMessage({ sg: 'request', id: id, method: method, params: params || {} }, '*');
		});
	}

	window.SGBridge = {
		standalone: standalone,
		call: call,
		ready: function () {
			if (!standalone) {
				window.parent.postMessage({ sg: 'ready' }, '*');
			}
		},
		hello: function () { return call('hello'); },
		session: function () { return call('session'); },
		login: function () { return call('login'); },
		logout: function () { return call('logout'); },
		salamgate: function (method, path, query, body, auth) {
			return call('salamgate', { method: method, path: path, query: query || undefined, body: body, auth: auth !== false });
		},
		digikala: function (path, query) { return call('digikala', { path: path, query: query || undefined }); },
		openDigikalaLogin: function () { return call('openDigikalaLogin'); },
		open: function (url) { return call('open', { url: url }); }
	};
})();
