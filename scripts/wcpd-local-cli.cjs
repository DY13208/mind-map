#!/usr/bin/env node
'use strict'

// 与网页提供下载的独立服务共用同一份实现。
const local = require('../web/public/tools/wcpd-local-cli.cjs')
module.exports = local
if (require.main === module) local.start()
