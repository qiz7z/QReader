// Dedicated smoke-test profile. Main app behavior runs unchanged except visibility.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
if (!process.env.QREADER_TEST_PROFILE) throw new Error('Missing isolated test profile')
app.setPath('userData', process.env.QREADER_TEST_PROFILE)
BrowserWindow.prototype.show = function () {}
BrowserWindow.prototype.maximize = function () {}
require(path.resolve(__dirname, '../electron/main.cjs'))
