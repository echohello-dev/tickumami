// The task logic is shared with the web app and server, one directory up.
const { getDefaultConfig } = require('expo/metro-config')
const path = require('node:path')

const config = getDefaultConfig(__dirname)
config.watchFolders = [path.resolve(__dirname, '../src/core')]
module.exports = config
