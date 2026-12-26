// Loaded before the app in tests, so test windows never appear over whatever you're doing.
const { BrowserWindow, app } = require('electron');
BrowserWindow.prototype.show = function () {};
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
