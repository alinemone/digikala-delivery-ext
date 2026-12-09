(function () {
	'use strict';

	var data = {};

	function persist(key, value) {
		window.parent.postMessage({ sg: 'storage', key: key, value: value }, '*');
	}

	var storage = {
		getItem: function (key) {
			return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
		},
		setItem: function (key, value) {
			data[key] = String(value);
			persist(key, data[key]);
		},
		removeItem: function (key) {
			delete data[key];
			persist(key, null);
		},
		clear: function () {
			Object.keys(data).forEach(storage.removeItem);
		},
		key: function (index) {
			return Object.keys(data)[index] || null;
		},
		get length() {
			return Object.keys(data).length;
		}
	};

	Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });

	function run(name, code) {
		if (/\.css$/.test(name)) {
			var style = document.createElement('style');
			style.textContent = code;
			document.head.appendChild(style);
			return;
		}
		(0, eval)(code + '\n//# sourceURL=salamgate/' + name);
	}

	window.addEventListener('message', function boot(event) {
		var message = event.data || {};
		if (event.source !== window.parent || message.sg !== 'boot') {
			return;
		}
		window.removeEventListener('message', boot);
		data = message.storage || {};
		window.SG_APP_VERSION = message.version;
		message.order.forEach(function (name) {
			run(name, message.files[name]);
		});
	});

	window.parent.postMessage({ sg: 'boot-request' }, '*');
})();
