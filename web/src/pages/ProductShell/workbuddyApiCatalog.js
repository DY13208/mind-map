// Generated from the official https://www.workbuddy.cn/apiDocs/api.yaml schema.
export const workbuddyApiCatalog = [
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/users",
    "summary": "查询企业成员列表",
    "group": "成员管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "page",
        "in": "query",
        "required": false,
        "description": "页码，默认1",
        "schema": {
          "type": "integer",
          "default": 1
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页数量，默认10",
        "schema": {
          "type": "integer",
          "default": 10
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "关键字过滤(uid或企业昵称)，默认模糊匹配",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "dep",
        "in": "query",
        "required": false,
        "description": "部门ID，过滤指定部门的成员",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "include_subtree",
        "in": "query",
        "required": false,
        "description": "是否包含子部门成员，默认false，需配合dep参数使用",
        "schema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "name": "is_root",
        "in": "query",
        "required": false,
        "description": "是否是根部门节点，默认false，为true时返回根部门成员+无部门成员，需配合dep参数使用",
        "schema": {
          "type": "boolean",
          "default": false
        }
      },
      {
        "name": "plugin_enabled",
        "in": "query",
        "required": false,
        "description": "插件启用状态, 不传-不过滤, 0-未启用, 1-已启用",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "use_cache",
        "in": "query",
        "required": false,
        "description": "是否使用缓存，默认true",
        "schema": {
          "type": "boolean",
          "default": true
        }
      },
      {
        "name": "exact_match",
        "in": "query",
        "required": false,
        "description": "是否精确匹配keyword，默认false(模糊匹配)，true启用精确匹配",
        "schema": {
          "type": "boolean",
          "default": false
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/users/{userId}/update",
    "summary": "修改企业用户信息",
    "group": "成员管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "userId",
        "in": "path",
        "required": true,
        "description": "用户 id",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userEnterpriseName": {
          "type": "string",
          "description": "企业内用户名称"
        },
        "phone": {
          "type": "string",
          "description": "手机号，必须+86开头"
        },
        "email": {
          "type": "string",
          "description": "邮箱"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/users/{userId}/delete",
    "summary": "删除企业用户",
    "group": "成员管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "userId",
        "in": "path",
        "required": true,
        "description": "用户 id",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/users/{userId}/password/update",
    "summary": "修改企业用户密码",
    "group": "成员管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "userId",
        "in": "path",
        "required": true,
        "description": "用户 id",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "password": {
          "type": "string",
          "description": "密码"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/info",
    "summary": "获取企业基础信息",
    "group": "企业管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/license",
    "summary": "获取企业license信息",
    "group": "企业管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 id",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/metrics/download_url/v2",
    "summary": "获取企业指标信息下载地址v2（新面板）",
    "group": "企业管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "queries",
        "in": "query",
        "required": true,
        "description": "需要查询的指标名称，多个指标用逗号分隔，对原始时序数据进行SUM聚合计算",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.start",
        "in": "query",
        "required": true,
        "description": "时间范围的开始时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.end",
        "in": "query",
        "required": true,
        "description": "时间范围的结束时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.step",
        "in": "query",
        "required": true,
        "description": "时间步长，单位为秒，step为range.start-range.end差值； 其他情况，start和end传值一样时，使用end减去step，就是要查的start时间",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/metrics/download_url",
    "summary": "获取企业指标信息下载地址v1（旧面板）",
    "group": "企业管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "queries",
        "in": "query",
        "required": true,
        "description": "需要查询的指标名称，多个指标用逗号分隔，对原始时序数据进行SUM聚合计算。\n支持的指标包括：\n- activeUserNum\n- completionActiveUserNum\n- chatActiveUserNum\n- chatNum\n- completionAcceptNum\n- completionAcceptLineNum\n- completionAcceptCharacterNum\n- lineIncreaseNum\n- completionGenerateLineRate\n- characterIncreaseNum\n- completionGenerateCharacterRate\n- completionNum\n- completionLineNum\n- completionCharacterNum\n- completionAcceptRate\n- completionAcceptLineRate\n- completionAcceptCharacterRate\n",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.start",
        "in": "query",
        "required": true,
        "description": "时间范围的开始时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.end",
        "in": "query",
        "required": true,
        "description": "时间范围的结束时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.step",
        "in": "query",
        "required": true,
        "description": "时间步长，单位为秒，step为range.start-range.end差值； 其他情况，start和end传值一样时，使用end减去step，就是要查的start时间",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/metrics",
    "summary": "获取企业指标信息v1(旧看板)",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "queries",
        "in": "query",
        "required": true,
        "description": "需要查询的指标名称，多个指标用逗号分隔，对原始时序数据进行SUM聚合计算。\n支持的指标包括：\n- activeUserNum\n- completionActiveUserNum\n- chatActiveUserNum\n- chatNum\n- completionAcceptNum\n- completionAcceptLineNum\n- completionAcceptCharacterNum\n- lineIncreaseNum\n- completionGenerateLineRate\n- characterIncreaseNum\n- completionGenerateCharacterRate\n- completionNum\n- completionLineNum\n- completionCharacterNum\n- completionAcceptRate\n- completionAcceptLineRate\n- completionAcceptCharacterRate\n",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.start",
        "in": "query",
        "required": true,
        "description": "时间范围的开始时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.end",
        "in": "query",
        "required": true,
        "description": "时间范围的结束时间，格式为 `YYYY-MM-DD HH:MM:SS`",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "range.step",
        "in": "query",
        "required": true,
        "description": "时间步长，单位为秒，step为range.start-range.end差值； 其他情况，start和end传值一样时，使用end减去step，就是要查的start时间",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/dashboard/analytics/activity",
    "summary": "活跃状态分析",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange",
        "memberFilter",
        "clientFilter",
        "pluginFilter",
        "viewType",
        "activityOptions"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "时间范围筛选",
          "properties": {
            "startTime": {
              "type": "string",
              "format": "date-time",
              "description": "开始时间"
            },
            "endTime": {
              "type": "string",
              "format": "date-time",
              "description": "结束时间"
            }
          }
        },
        "memberFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "成员筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的成员ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "clientFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "客户端筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的客户端选择列表",
              "items": {
                "type": "object",
                "properties": {
                  "clientId": {
                    "type": "string",
                    "description": "客户端ID"
                  },
                  "versions": {
                    "type": "object",
                    "properties": {
                      "type": {},
                      "data": {}
                    }
                  }
                }
              }
            }
          }
        },
        "pluginFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "插件版本筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的插件版本ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "viewType": {
          "type": "string",
          "enum": [
            "metrics",
            "trends"
          ],
          "description": "视图类型"
        },
        "activityOptions": {
          "type": "object",
          "required": [
            "distributionDimension"
          ],
          "description": "活跃状态分析特有选项",
          "properties": {
            "distributionDimension": {
              "type": "string",
              "description": "活跃用户分布维度（如clientName、clientVersion、pluginVersion、none）"
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/dashboard/analytics/dialog",
    "summary": "对话分析",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange",
        "memberFilter",
        "clientFilter",
        "pluginFilter",
        "viewType"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "时间范围筛选",
          "properties": {
            "startTime": {
              "type": "string",
              "format": "date-time",
              "description": "开始时间"
            },
            "endTime": {
              "type": "string",
              "format": "date-time",
              "description": "结束时间"
            }
          }
        },
        "memberFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "成员筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的成员ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "clientFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "客户端筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的客户端选择列表",
              "items": {
                "type": "object",
                "properties": {
                  "clientId": {
                    "type": "string",
                    "description": "客户端ID"
                  },
                  "versions": {
                    "type": "object",
                    "properties": {
                      "type": {},
                      "data": {}
                    }
                  }
                }
              }
            }
          }
        },
        "pluginFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "插件版本筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的插件版本ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "viewType": {
          "type": "string",
          "enum": [
            "metrics",
            "trends"
          ],
          "description": "视图类型"
        },
        "dialogOptions": {
          "type": "object",
          "description": "对话分析特有选项",
          "properties": {
            "distributionDimension": {
              "type": "string",
              "description": "分布维度"
            },
            "abilities": {
              "type": "object",
              "description": "能力筛选（多选）",
              "properties": {
                "type": {
                  "type": "string",
                  "enum": [
                    "all",
                    "selected"
                  ]
                },
                "data": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            },
            "models": {
              "type": "object",
              "description": "模型筛选（多选）",
              "properties": {
                "type": {
                  "type": "string",
                  "enum": [
                    "all",
                    "selected"
                  ]
                },
                "data": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/dashboard/analytics/completion",
    "summary": "补全分析",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange",
        "memberFilter",
        "clientFilter",
        "pluginFilter",
        "viewType"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "时间范围筛选",
          "properties": {
            "startTime": {
              "type": "string",
              "format": "date-time",
              "description": "开始时间"
            },
            "endTime": {
              "type": "string",
              "format": "date-time",
              "description": "结束时间"
            }
          }
        },
        "memberFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "成员筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的成员ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "clientFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "客户端筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的客户端选择列表",
              "items": {
                "type": "object",
                "properties": {
                  "clientId": {
                    "type": "string",
                    "description": "客户端ID"
                  },
                  "versions": {
                    "type": "object",
                    "properties": {
                      "type": {},
                      "data": {}
                    }
                  }
                }
              }
            }
          }
        },
        "pluginFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "插件版本筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的插件版本ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "viewType": {
          "type": "string",
          "enum": [
            "metrics",
            "trends"
          ],
          "description": "视图类型"
        },
        "completionOptions": {
          "type": "object",
          "description": "补全分析特有选项",
          "properties": {
            "languageFilter": {
              "type": "object",
              "description": "语言筛选（多选）",
              "properties": {
                "type": {
                  "type": "string",
                  "enum": [
                    "all",
                    "selected"
                  ]
                },
                "data": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            },
            "models": {
              "type": "object",
              "description": "模型筛选（多选）",
              "properties": {
                "type": {
                  "type": "string",
                  "enum": [
                    "all",
                    "selected"
                  ]
                },
                "data": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            },
            "distributionDimension": {
              "type": "string",
              "description": "分布维度"
            },
            "statisticsType": {
              "type": "string",
              "description": "统计类型（如count、line、character）"
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/dashboard/analytics/generation",
    "summary": "代码生成分析",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange",
        "memberFilter",
        "clientFilter",
        "pluginFilter",
        "viewType"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "时间范围筛选",
          "properties": {
            "startTime": {
              "type": "string",
              "format": "date-time",
              "description": "开始时间"
            },
            "endTime": {
              "type": "string",
              "format": "date-time",
              "description": "结束时间"
            }
          }
        },
        "memberFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "成员筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的成员ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "clientFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "客户端筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的客户端选择列表",
              "items": {
                "type": "object",
                "properties": {
                  "clientId": {
                    "type": "string",
                    "description": "客户端ID"
                  },
                  "versions": {
                    "type": "object",
                    "properties": {
                      "type": {},
                      "data": {}
                    }
                  }
                }
              }
            }
          }
        },
        "pluginFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "插件版本筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的插件版本ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "viewType": {
          "type": "string",
          "enum": [
            "metrics",
            "trends"
          ],
          "description": "视图类型"
        },
        "generationOptions": {
          "type": "object",
          "description": "代码生成分析特有选项",
          "properties": {
            "distributionDimension": {
              "type": "string",
              "description": "分布维度"
            },
            "statisticsType": {
              "type": "string",
              "description": "统计类型（如line、character）"
            },
            "languageFilter": {
              "type": "object",
              "description": "语言筛选（多选）",
              "properties": {
                "type": {
                  "type": "string",
                  "enum": [
                    "all",
                    "selected"
                  ]
                },
                "data": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/dashboard/member/data",
    "summary": "分页获取成员数据",
    "group": "监控指标",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange",
        "memberFilter",
        "clientFilter",
        "pluginFilter",
        "pagination"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "时间范围筛选",
          "properties": {
            "startTime": {
              "type": "string",
              "format": "date-time",
              "description": "开始时间"
            },
            "endTime": {
              "type": "string",
              "format": "date-time",
              "description": "结束时间"
            }
          }
        },
        "memberFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "成员筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的成员ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "clientFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "客户端筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的客户端选择列表",
              "items": {
                "type": "object",
                "properties": {
                  "clientId": {
                    "type": "string",
                    "description": "客户端ID"
                  },
                  "versions": {
                    "type": "object",
                    "properties": {
                      "type": {},
                      "data": {}
                    }
                  }
                }
              }
            }
          }
        },
        "pluginFilter": {
          "type": "object",
          "required": [
            "type"
          ],
          "description": "插件版本筛选",
          "properties": {
            "type": {
              "type": "string",
              "enum": [
                "all",
                "selected"
              ],
              "description": "筛选类型"
            },
            "data": {
              "type": "array",
              "description": "当type为selected时的插件版本ID列表",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "pagination": {
          "type": "object",
          "required": [
            "page",
            "pageSize"
          ],
          "description": "分页参数",
          "properties": {
            "page": {
              "type": "integer",
              "description": "页码（从1开始）"
            },
            "pageSize": {
              "type": "integer",
              "description": "每页数量"
            }
          }
        },
        "memberOptions": {
          "type": "object",
          "description": "成员数据模块特定筛选条件",
          "properties": {
            "sortBy": {
              "type": "string",
              "description": "排序字段（如memberName、lastActiveTime、dialogCount、completionGenerateCount、aiGenerateCodeLines等）"
            },
            "sortOrder": {
              "type": "string",
              "enum": [
                "asc",
                "desc"
              ],
              "description": "排序方向"
            },
            "searchKeyword": {
              "type": "string",
              "description": "搜索成员名称或昵称的关键词"
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/members",
    "summary": "查询企业成员列表",
    "group": "成员管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "页码（从 1 开始），不传默认为 1",
        "schema": {
          "type": "integer",
          "default": 1,
          "minimum": 1,
          "format": "int32"
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页大小，默认 20，上限 200",
        "schema": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 200,
          "format": "int32"
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "可选，对 userName、email 做不区分大小写的模糊匹配",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "oneidAliasIds",
        "in": "query",
        "required": false,
        "description": "OneID alias ID 精确筛选，可重复传参。已不是本企业成员的也算未命中。全部未命中时返回空列表，不会退回全量成员。命中成员的 userId 为 WorkBuddy 用户 UUID。企业未接入 OneID 返回业务码 10118。",
        "schema": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/license/overview",
    "summary": "查询企业 License 概览",
    "group": "License 管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/license/members/query",
    "summary": "查询用户授权状态",
    "group": "License 管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "description": "用户 UUID 列表（与 userNames 二选一必填，单次最多 200 个）",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "description": "用户名列表（与 userIds 二选一必填）",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/license/members/grant",
    "summary": "批量授权用户 License",
    "group": "License 管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "description": "用户 UUID 列表（与 userNames 二选一必填，单次最多 200 个）",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "description": "用户名列表（与 userIds 二选一必填）",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/usage/quota-cycle",
    "summary": "查询企业额度控制周期",
    "group": "用量管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/usage/default-quota",
    "summary": "查询企业默认额度",
    "group": "用量管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/default-quota/update",
    "summary": "调整企业默认额度",
    "group": "用量管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "limitType"
      ],
      "properties": {
        "limitType": {
          "type": "string",
          "enum": [
            "limited",
            "unlimited"
          ],
          "description": "限量类型：limited（有限量）、unlimited（不限量）"
        },
        "newLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 999999999,
          "format": "int64",
          "description": "新限量值（Credits），limitType=limited 时必填，取值范围 1 ~ 999999999（如需不限量请设置 limitType=unlimited）"
        },
        "cycleType": {
          "type": "string",
          "description": "周期类型，默认 MONTHLY（可不传）"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/members/query",
    "summary": "批量查询成员额度+用量",
    "group": "用量管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "description": "用户 UUID 列表（推荐使用，与 userNames 至少提供一个），必须为标准 UUID 格式",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "description": "用户名列表（与 userIds 至少提供一个），单次最多 20 个。 ⚠️ 含特殊符号、空格、中英文混排、全半角差异、Emoji 等字符时可能无法匹配， 优先推荐使用 userIds。\n",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "pageNum": {
          "type": "integer",
          "format": "int32",
          "description": "页码，从 1 开始，默认 1"
        },
        "pageSize": {
          "type": "integer",
          "format": "int32",
          "description": "每页大小，默认 20，最大 500"
        },
        "startTime": {
          "type": "string",
          "format": "date-time",
          "description": "用量统计开始时间（ISO 8601，含时区），可选"
        },
        "endTime": {
          "type": "string",
          "format": "date-time",
          "description": "用量统计结束时间（ISO 8601，含时区），可选"
        },
        "authStatus": {
          "type": "string",
          "enum": [
            "",
            "authorized",
            "unauthorized"
          ],
          "default": "",
          "description": "客户端授权状态筛选，可选。空串或不传表示全部（默认）； authorized 仅返回已授权成员，unauthorized 仅返回未授权成员。 授权状态严格指成员是否持有客户端授权，与账号启用状态、成员审核状态无关。 过滤在分页之前执行：不满足条件的成员不会占用分页位置。 传入其它值返回 400。\n"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/members/limit-query",
    "summary": "批量查询成员限量配置",
    "group": "用量管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "description": "用户 UUID 列表（推荐使用，与 userNames 至少提供一个）",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "description": "用户名列表（与 userIds 至少提供一个），单次最多 100 个。 ⚠️ 含特殊符号、空格、中英文混排、全半角差异、Emoji 等字符时可能无法匹配， 优先推荐使用 userIds。\n",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "pageNum": {
          "type": "integer",
          "format": "int32",
          "description": "页码，从 1 开始，默认 1"
        },
        "pageSize": {
          "type": "integer",
          "format": "int32",
          "description": "每页大小，默认 20，最大 500"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/members/quota/update",
    "summary": "批量调整指定成员额度",
    "group": "用量管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "limitType"
      ],
      "properties": {
        "userIds": {
          "type": "array",
          "description": "用户 UUID 列表（推荐使用，与 userNames 至少提供一个）",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "description": "用户名列表（与 userIds 至少提供一个），单次最多 20 个。 ⚠️ 含特殊符号、空格、中英文混排、全半角差异、Emoji 等字符时可能无法匹配， 导致目标成员额度未被调整且调用方无法感知，优先推荐使用 userIds。\n",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "limitType": {
          "type": "string",
          "enum": [
            "limited",
            "unlimited"
          ],
          "description": "限量类型：limited（有限量）、unlimited（不限量）"
        },
        "newLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 999999999,
          "format": "int64",
          "description": "新限量值（Credits），limitType=limited 时必填，取值范围 1 ~ 999999999（如需不限量请设置 limitType=unlimited）"
        },
        "cycleType": {
          "type": "string",
          "description": "周期类型，默认 MONTHLY（可不传）"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/departments/{departmentId}/quota/update",
    "summary": "调整部门下所有成员额度",
    "group": "用量管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "departmentId",
        "in": "path",
        "required": true,
        "description": "部门 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "limitType"
      ],
      "properties": {
        "limitType": {
          "type": "string",
          "enum": [
            "limited",
            "unlimited"
          ],
          "description": "限量类型：limited（有限量）、unlimited（不限量）"
        },
        "newLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 999999999,
          "format": "int64",
          "description": "新限量值（Credits），limitType=limited 时必填，取值范围 1 ~ 999999999（如需不限量请设置 limitType=unlimited）"
        },
        "cycleType": {
          "type": "string",
          "description": "周期类型，默认 MONTHLY（可不传）"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models/builtin",
    "summary": "查询企业内置模型列表",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/builtin/{modelId}/toggle",
    "summary": "启停内置模型",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "内置模型 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean",
          "description": "目标状态：true=启用，false=禁用"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/builtin/{modelId}/visibility",
    "summary": "设置内置模型可见范围",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "内置模型 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "scope"
      ],
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "all",
            "specified"
          ],
          "description": "可见范围：all=全员可见，specified=指定白名单"
        },
        "userIds": {
          "type": "array",
          "description": "可见用户 UUID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "groupIds": {
          "type": "array",
          "description": "可见部门 ID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models/custom",
    "summary": "查询自定义模型列表",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "页码（从 1 开始，默认 1）",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页记录数（默认 20，最大 500）",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/custom",
    "summary": "新增自定义模型",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "displayName",
        "provider",
        "baseUrl",
        "apiKey",
        "modelName",
        "scope"
      ],
      "properties": {
        "displayName": {
          "type": "string",
          "description": "展示名称，1~100 字符"
        },
        "provider": {
          "type": "string",
          "description": "模型厂商（如 openai / azure / other）"
        },
        "baseUrl": {
          "type": "string",
          "description": "推理服务基地址"
        },
        "apiKey": {
          "type": "string",
          "description": "模型访问凭据（明文传入，服务端持久化）"
        },
        "modelName": {
          "type": "string",
          "description": "供应商原始模型标识"
        },
        "contextLength": {
          "type": "integer",
          "description": "输入上下文长度"
        },
        "supportsImages": {
          "type": "boolean",
          "description": "该模型是否支持图片输入（多模态），缺省 false"
        },
        "enabled": {
          "type": "boolean",
          "description": "是否立即启用"
        },
        "scope": {
          "type": "string",
          "enum": [
            "all",
            "specified"
          ],
          "description": "可见范围"
        },
        "userIds": {
          "type": "array",
          "description": "可见用户 UUID 列表（Scope=specified 时生效）",
          "items": {
            "type": "string"
          }
        },
        "groupIds": {
          "type": "array",
          "description": "可见部门 ID 列表（Scope=specified 时生效）",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models/custom/{modelId}",
    "summary": "查询自定义模型详情",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "自定义模型 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/custom/{modelId}/delete",
    "summary": "删除自定义模型",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "自定义模型 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/custom/{modelId}/visibility",
    "summary": "设置自定义模型可见范围",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "自定义模型 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "scope"
      ],
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "all",
            "specified"
          ],
          "description": "可见范围"
        },
        "userIds": {
          "type": "array",
          "description": "可见用户 UUID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "groupIds": {
          "type": "array",
          "description": "可见部门 ID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models/available",
    "summary": "查询用户可用模型",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "userId",
        "in": "query",
        "required": true,
        "description": "待查询的用户 UUID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models",
    "summary": "统一查询模型列表（内置 + 自定义）",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": false,
        "description": "模型来源过滤：builtin / custom / all（默认 all）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom",
            "all"
          ]
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "页码（从 1 开始，默认 1）",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页记录数（默认 20，最大 500）",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "enabled",
        "in": "query",
        "required": false,
        "description": "按启用状态过滤（true/false，缺省不过滤）",
        "schema": {
          "type": "boolean"
        }
      },
      {
        "name": "provider",
        "in": "query",
        "required": false,
        "description": "按供应商精确过滤（缺省不过滤）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/models/{modelId}",
    "summary": "统一查询模型详情",
    "group": "模型管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "复合模型标识（builtin:<id> / custom:<id>）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/{modelId}/toggle",
    "summary": "统一启用/禁用模型",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "复合模型标识（builtin:<id> / custom:<id>）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean",
          "description": "目标状态：true=启用，false=禁用"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/models/{modelId}/visibility",
    "summary": "统一设置模型作用范围",
    "group": "模型管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "modelId",
        "in": "path",
        "required": true,
        "description": "复合模型标识（builtin:<id> / custom:<id>）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "scope"
      ],
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "all",
            "specified"
          ],
          "description": "作用范围：all=全员可见，specified=指定白名单"
        },
        "userIds": {
          "type": "array",
          "description": "可见用户 UUID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "groupIds": {
          "type": "array",
          "description": "可见部门 ID 列表（Scope=specified 时建议提供；单次最多 1000 条）",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/groups",
    "summary": "列表查询用户组",
    "group": "用户组管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "page",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 1,
          "minimum": 1
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 200
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/groups/{groupId}",
    "summary": "用户组详情",
    "group": "用户组管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "groupId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/groups/{groupId}/members",
    "summary": "用户组成员查询",
    "group": "用户组管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "groupId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "page",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 1
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 20,
          "maximum": 200
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/groups/{groupId}/members/add",
    "summary": "批量添加用户组成员/部门",
    "group": "用户组管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "groupId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "orgNodeIds": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/groups/{groupId}/members/remove",
    "summary": "批量移除用户组成员/部门",
    "group": "用户组管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "groupId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "orgNodeIds": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/groups/{groupId}/members/replace",
    "summary": "全量覆盖用户组成员",
    "group": "用户组管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "groupId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "userNames": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "clearAll": {
          "type": "boolean",
          "default": false
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/usage/members/detail",
    "summary": "用量明细查询",
    "group": "用量管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "timeRange"
      ],
      "properties": {
        "timeRange": {
          "type": "object",
          "required": [
            "startTime",
            "endTime"
          ],
          "description": "查询时间范围（必填）。支持 RFC3339 / DateTime / DateOnly 三种格式。version=2 时：startTime 不可早于今天往前 90 天，且 startTime~endTime 跨度不超过 31 个日历日。",
          "properties": {
            "startTime": {
              "type": "string",
              "description": "开始时间（含），如 2025-12-01T00:00:00+08:00"
            },
            "endTime": {
              "type": "string",
              "description": "结束时间（含），如 2025-12-31T23:59:59+08:00"
            }
          }
        },
        "departmentIds": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "userIds": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "eventTypes": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "principalTypes": {
          "type": "array",
          "description": "仅旧分页模式 version=0/1 支持；version=2 不支持，传入会返回 400",
          "items": {
            "type": "string",
            "enum": [
              "user",
              "app"
            ]
          }
        },
        "pageNum": {
          "type": "integer",
          "default": 1,
          "description": "【V1 专用】页码，从 1 开始；version=2 时忽略"
        },
        "pageSize": {
          "type": "integer",
          "default": 100,
          "maximum": 1000,
          "description": "每页大小，最大 1000，超出返回 400（BATCH_SIZE_EXCEEDED）；V1/V2 均生效"
        },
        "groupId": {
          "type": "string",
          "description": "按用户组过滤（可选）"
        },
        "version": {
          "type": "integer",
          "enum": [
            0,
            1,
            2
          ],
          "default": 0,
          "description": "分页模式：0/1=兼容模式（pageNum/pageSize 翻页）；2=游标模式（pageToken/nextPageToken 翻页，可拉全量）"
        },
        "pageToken": {
          "type": "string",
          "description": "【V2 专用】游标。首页留空；后续请求填上一页响应返回的 nextPageToken"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/members/add",
    "summary": "批量添加企业成员",
    "group": "成员管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "members"
      ],
      "properties": {
        "members": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "object",
            "required": [
              "username",
              "email"
            ],
            "properties": {
              "username": {
                "type": "string",
                "maxLength": 64
              },
              "email": {
                "type": "string",
                "maxLength": 254
              },
              "firstName": {
                "type": "string"
              },
              "lastName": {
                "type": "string"
              },
              "initialPassword": {
                "type": "string",
                "maxLength": 128
              }
            }
          }
        },
        "grantLicense": {
          "type": "boolean",
          "default": false
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/license/members/revoke",
    "summary": "批量撤销用户 License",
    "group": "License 管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userIds": {
          "type": "array",
          "maxItems": 100,
          "minItems": 1,
          "items": {
            "type": "string",
            "format": "uuid"
          }
        },
        "oneidAliasIds": {
          "type": "array",
          "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
          "items": {
            "type": "string"
          }
        },
        "reason": {
          "type": "string",
          "description": "撤销原因（写入审计 detail）"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/skills",
    "summary": "查询技能列表（内置 + 自建）",
    "group": "技能管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "技能来源（必填）：builtin / custom",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "名称模糊搜索",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "categoryId",
        "in": "query",
        "required": false,
        "description": "按分类过滤",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      },
      {
        "name": "publishStatus",
        "in": "query",
        "required": false,
        "description": "发布状态过滤（仅 custom）：draft / published",
        "schema": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ]
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "页码（从 1 开始，默认 1）",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页记录数（默认 20）",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skills",
    "summary": "上传自建技能（multipart）",
    "group": "技能管理",
    "multipart": true,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name",
        "displayName"
      ],
      "properties": {
        "package": {
          "type": "string",
          "format": "binary",
          "description": "技能包 zip（可选；不传 = 草稿创建。publishStatus=published 时必填）"
        },
        "name": {
          "type": "string",
          "description": "slug（ASCII kebab-case），max=64"
        },
        "displayName": {
          "type": "string",
          "description": "企业内唯一展示名，max=30"
        },
        "displayNameEn": {
          "type": "string",
          "description": "max=60"
        },
        "descriptionZh": {
          "type": "string",
          "description": "max=500"
        },
        "descriptionEn": {
          "type": "string",
          "description": "max=1000"
        },
        "icon": {
          "type": "string",
          "description": "缺省 letter:auto"
        },
        "version": {
          "type": "string",
          "description": "缺省 1.0.0"
        },
        "publishStatus": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ],
          "description": "缺省 published"
        },
        "categoryId": {
          "type": "integer",
          "format": "int64",
          "description": "draft 可空；published 必填且属当前企业"
        },
        "expectedMd5": {
          "type": "string",
          "description": "可选；传则与服务端实算 md5 比对，不符返回参数错误"
        },
        "expectedSha256": {
          "type": "string",
          "description": "可选；同上"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}",
    "summary": "查询自建技能详情",
    "group": "技能管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，与 admin 一致），如 sk-123",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}/update",
    "summary": "更新自建技能（multipart，可选新包）",
    "group": "技能管理",
    "multipart": true,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，仅 custom）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "package": {
          "type": "string",
          "format": "binary",
          "description": "新技能包 zip（可选；传则替换）"
        },
        "name": {
          "type": "string"
        },
        "displayName": {
          "type": "string"
        },
        "displayNameEn": {
          "type": "string"
        },
        "descriptionZh": {
          "type": "string"
        },
        "descriptionEn": {
          "type": "string"
        },
        "icon": {
          "type": "string"
        },
        "version": {
          "type": "string"
        },
        "publishStatus": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ]
        },
        "status": {
          "type": "string",
          "enum": [
            "enabled",
            "disabled"
          ],
          "description": "禁用时须同时传 disabledReason"
        },
        "disabledReason": {
          "type": "string",
          "description": "只能与 status 一起 patch"
        },
        "categoryId": {
          "type": "integer",
          "format": "int64"
        },
        "expectedMd5": {
          "type": "string"
        },
        "expectedSha256": {
          "type": "string"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}/delete",
    "summary": "删除自建技能",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，仅 custom）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}/toggle",
    "summary": "启用 / 禁用技能（内置 + 自建）",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean",
          "description": "true=启用，false=禁用"
        },
        "disabledReason": {
          "type": "string",
          "description": "禁用时必填"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}/visibility",
    "summary": "设置技能可见范围（内置 + 自建）",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "type"
      ],
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "all",
            "scope_list"
          ]
        },
        "scopes": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "scopeType": {
                "type": "string",
                "enum": [
                  "user",
                  "group",
                  "department"
                ]
              },
              "scopeId": {
                "type": "string"
              },
              "scopeName": {
                "type": "string"
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/skills/{skillRef}/visibility",
    "summary": "查询技能可见范围（内置 + 自建）",
    "group": "技能管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "skillRef",
        "in": "path",
        "required": true,
        "description": "技能 skill_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/skill-categories",
    "summary": "技能分类列表（含关联数）",
    "group": "技能管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skill-categories",
    "summary": "新增技能分类",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name"
      ],
      "properties": {
        "name": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "sortOrder": {
          "type": "integer"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skill-categories/{id}/update",
    "summary": "更新技能分类",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "id",
        "in": "path",
        "required": true,
        "description": "分类 ID",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "sortOrder": {
          "type": "integer"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skill-categories/{id}/delete",
    "summary": "删除技能分类",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "id",
        "in": "path",
        "required": true,
        "description": "分类 ID",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/skill-categories/reorder",
    "summary": "重排技能分类",
    "group": "技能管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "orderedIds"
      ],
      "properties": {
        "orderedIds": {
          "type": "array",
          "items": {
            "type": "integer",
            "format": "int64"
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/experts",
    "summary": "查询专家列表（内置 + 自建）",
    "group": "专家管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "专家来源（必填）：builtin / custom",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "名称模糊搜索",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "categoryId",
        "in": "query",
        "required": false,
        "description": "按分类过滤",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      },
      {
        "name": "publishStatus",
        "in": "query",
        "required": false,
        "description": "发布状态过滤（仅 custom）：draft / published",
        "schema": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ]
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "页码（从 1 开始，默认 1）",
        "schema": {
          "type": "integer"
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "每页记录数（默认 20）",
        "schema": {
          "type": "integer"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/experts",
    "summary": "上传自建专家（multipart）",
    "group": "专家管理",
    "multipart": true,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name",
        "displayName"
      ],
      "properties": {
        "package": {
          "type": "string",
          "format": "binary",
          "description": "专家包 zip（可选；publishStatus=published 时必填）"
        },
        "name": {
          "type": "string",
          "description": "slug，max=64"
        },
        "displayName": {
          "type": "string",
          "description": "企业内唯一展示名，max=30"
        },
        "displayNameEn": {
          "type": "string",
          "description": "max=60"
        },
        "professionZh": {
          "type": "string",
          "description": "中文职业"
        },
        "professionEn": {
          "type": "string",
          "description": "英文职业"
        },
        "agentName": {
          "type": "string"
        },
        "descriptionZh": {
          "type": "string",
          "description": "max=500"
        },
        "descriptionEn": {
          "type": "string",
          "description": "max=1000"
        },
        "icon": {
          "type": "string"
        },
        "version": {
          "type": "string"
        },
        "publishStatus": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ],
          "description": "缺省 published"
        },
        "categoryId": {
          "type": "integer",
          "format": "int64",
          "description": "draft 可空；published 必填"
        },
        "expectedMd5": {
          "type": "string"
        },
        "expectedSha256": {
          "type": "string"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}",
    "summary": "查询自建专家详情",
    "group": "专家管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，与 admin 一致），如 ex-123",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}/update",
    "summary": "更新自建专家（multipart，可选新包）",
    "group": "专家管理",
    "multipart": true,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，仅 custom）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "package": {
          "type": "string",
          "format": "binary",
          "description": "新专家包 zip（可选）"
        },
        "name": {
          "type": "string"
        },
        "displayName": {
          "type": "string"
        },
        "displayNameEn": {
          "type": "string"
        },
        "professionZh": {
          "type": "string"
        },
        "professionEn": {
          "type": "string"
        },
        "agentName": {
          "type": "string"
        },
        "descriptionZh": {
          "type": "string"
        },
        "descriptionEn": {
          "type": "string"
        },
        "icon": {
          "type": "string"
        },
        "version": {
          "type": "string"
        },
        "publishStatus": {
          "type": "string",
          "enum": [
            "draft",
            "published"
          ]
        },
        "status": {
          "type": "string",
          "enum": [
            "enabled",
            "disabled"
          ],
          "description": "禁用时须同时传 disabledReason"
        },
        "disabledReason": {
          "type": "string"
        },
        "categoryId": {
          "type": "integer",
          "format": "int64"
        },
        "expectedMd5": {
          "type": "string"
        },
        "expectedSha256": {
          "type": "string"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}/delete",
    "summary": "删除自建专家",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，仅 custom）",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}/toggle",
    "summary": "启用 / 禁用专家（内置 + 自建）",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean",
          "description": "true=启用，false=禁用"
        },
        "disabledReason": {
          "type": "string",
          "description": "禁用时必填"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}/visibility",
    "summary": "设置专家可见范围（内置 + 自建）",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "type"
      ],
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "all",
            "scope_list"
          ]
        },
        "scopes": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "scopeType": {
                "type": "string",
                "enum": [
                  "user",
                  "group",
                  "department"
                ]
              },
              "scopeId": {
                "type": "string"
              },
              "scopeName": {
                "type": "string"
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/experts/{expertRef}/visibility",
    "summary": "查询专家可见范围（内置 + 自建）",
    "group": "专家管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "expertRef",
        "in": "path",
        "required": true,
        "description": "专家 expert_id（原始 id，与 admin 一致）",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": true,
        "description": "来源 builtin / custom（必填，区分内置/自建）",
        "schema": {
          "type": "string",
          "enum": [
            "builtin",
            "custom"
          ]
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/expert-categories",
    "summary": "专家分类列表（含关联数）",
    "group": "专家管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/expert-categories",
    "summary": "新增专家分类",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name"
      ],
      "properties": {
        "name": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "sortOrder": {
          "type": "integer"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/expert-categories/{id}/update",
    "summary": "更新专家分类",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "id",
        "in": "path",
        "required": true,
        "description": "分类 ID",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "sortOrder": {
          "type": "integer"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/expert-categories/{id}/delete",
    "summary": "删除专家分类",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "id",
        "in": "path",
        "required": true,
        "description": "分类 ID",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/expert-categories/reorder",
    "summary": "重排专家分类",
    "group": "专家管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "orderedIds"
      ],
      "properties": {
        "orderedIds": {
          "type": "array",
          "items": {
            "type": "integer",
            "format": "int64"
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/session-logs/query",
    "summary": "筛选对话日志列表",
    "group": "日志管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "timeRange": {
          "type": "object",
          "description": "查询时间范围（可整体省略）。省略时按 [开启采集时间, 当前时间] 合成。",
          "properties": {
            "startTime": {
              "type": "string",
              "description": "开始时间（含），格式 YYYY-MM-DD HH:mm:ss，服务端本地时区"
            },
            "endTime": {
              "type": "string",
              "description": "结束时间（含），格式 YYYY-MM-DD HH:mm:ss，服务端本地时区"
            }
          }
        },
        "filter": {
          "type": "object",
          "description": "筛选条件（可整体省略）。任一字段缺省或传空数组均视为不按该维度筛选。",
          "properties": {
            "keyword": {
              "type": "string",
              "maxLength": 200,
              "description": "模糊匹配请求人 / 会话请求 ID / 输入内容摘要三列（命中任一即返回）。查询指定会话时把会话请求 ID 传这里。"
            },
            "userNames": {
              "type": "array",
              "maxItems": 20,
              "description": "按请求人精确匹配，最多 20 个",
              "items": {
                "type": "string"
              }
            },
            "oneidAliasIds": {
              "type": "array",
              "description": "OneID alias ID 列表（OneID 控制台「用户ID」列）。与 userIds、userNames 互斥。空白项会先被忽略，忽略后为空则视为未传，不触发互斥。命中后按 WorkBuddy userId 处理，出参 userId 为 WB 用户 UUID。换不出用户、或换出的人已不是本企业成员（如已移除）都算未命中，记入 invalidOneidAliasIds 或失败列表；全部未命中返回空结果，不会退化为全量。企业未接入 OneID 时返回业务码 10118。",
              "items": {
                "type": "string"
              }
            },
            "modelNames": {
              "type": "array",
              "maxItems": 20,
              "description": "按模型名称精确匹配，最多 20 个",
              "items": {
                "type": "string"
              }
            },
            "clientTypes": {
              "type": "array",
              "maxItems": 20,
              "description": "按操作端精确匹配，最多 20 个。常见取值：WorkBuddy、CodeBuddy、VSCode",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "orderBy": {
          "type": "string",
          "maxLength": 200,
          "description": "排序规则，格式 `字段:方向`，多字段以逗号分隔。允许字段：startTime、userName；允许方向：asc、desc。默认 startTime:desc"
        },
        "pageNum": {
          "type": "integer",
          "default": 1,
          "minimum": 1,
          "description": "页码（从 1 开始），不传默认 1"
        },
        "pageSize": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 100,
          "description": "每页大小，不传默认 20，最大 100，超出返回 400"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/session-logs/settings",
    "summary": "查询对话日志设置",
    "group": "日志管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/session-logs/settings/update",
    "summary": "更新对话日志设置",
    "group": "日志管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean",
          "description": "是否开启对话日志采集（必填）"
        },
        "retentionDays": {
          "type": "integer",
          "minimum": 1,
          "description": "保留天数，省略则保留原有取值；上限见「查询对话日志设置」的 maxRetentionDays"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/session-logs/{conversationRequestId}",
    "summary": "查询对话日志详情",
    "group": "日志管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "conversationRequestId",
        "in": "path",
        "required": true,
        "description": "会话请求 ID，需做 URL 编码",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/traces/query",
    "summary": "查询对话 Trace 列表",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "cursor": {
          "type": "string",
          "description": "游标：上一页响应的 nextCursor；首次请求不传。传入时忽略 page，不受 10000 深度上限约束"
        },
        "page": {
          "type": "integer",
          "default": 1,
          "minimum": 1,
          "description": "页码（从 1 开始；传 cursor 时忽略）"
        },
        "pageSize": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 50,
          "description": "每页大小，最大 50"
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        },
        "traceId": {
          "type": "string",
          "description": "Trace ID 精确匹配"
        },
        "sessionId": {
          "type": "string",
          "description": "会话 ID 精确匹配"
        },
        "userId": {
          "type": "string",
          "description": "用户 ID 精确匹配"
        },
        "oneidAliasId": {
          "type": "string",
          "description": "OneID alias ID（控制台「用户ID」）。与 userId 互斥。纯空白视为未传，不触发互斥。已不是本企业成员的也算未命中。命中后按 WorkBuddy userId 筛选，出参 userId 为 WB 用户 UUID。未命中返回空结果并带 invalidOneidAliasIds。企业未接入 OneID 返回业务码 10118。"
        },
        "durationMinMs": {
          "type": "integer",
          "minimum": 0,
          "format": "int64",
          "description": "耗时下界（毫秒）"
        },
        "durationMaxMs": {
          "type": "integer",
          "minimum": 0,
          "format": "int64",
          "description": "耗时上界（毫秒）"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/traces/detail",
    "summary": "查询对话 Trace 详情",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "traceId"
      ],
      "properties": {
        "traceId": {
          "type": "string",
          "maxLength": 128,
          "description": "Trace ID（去除首尾空白后不能为空，最长 128 字符）"
        },
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "description": "查询时间窗（可选，近 30 天内、跨度不超过 7 天）。推荐由列表行 startTimeMs / durationMs 推算（开始 − 1 小时 ~ 开始 + 耗时 + 1 小时）；不传默认近 7 天，此时开始时间早于 7 天前的 Trace 返回 404，查询 7 天前的 Trace 须传入",
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；推荐 = 列表行 startTimeMs / 1000 − 3600）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒，跨度不超过 7 天；推荐 = min((startTimeMs + durationMs) / 1000 + 3600, 当前时间)）"
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/traces/export",
    "summary": "批量导出对话 Trace 详情",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "description": "traceIds 与 traces 二选一",
      "properties": {
        "traceIds": {
          "type": "array",
          "maxItems": 100,
          "minItems": 1,
          "description": "待导出的 Trace ID 列表（自动去重；详情默认按近 7 天查询）",
          "items": {
            "type": "string",
            "maxLength": 128
          }
        },
        "traces": {
          "type": "array",
          "maxItems": 200,
          "minItems": 1,
          "description": "待导出的列表行（推荐）：带开始时间与耗时，详情按每条 Trace 自身时间窗查询；同一 traceId 多行合并，去重后不超过 100 条",
          "items": {
            "type": "object",
            "required": [
              "traceId",
              "startTimeMs"
            ],
            "properties": {
              "traceId": {
                "type": "string",
                "maxLength": 128,
                "description": "Trace ID"
              },
              "startTimeMs": {
                "type": "integer",
                "format": "int64",
                "description": "列表行开始时间（Unix 毫秒，近 30 天内）"
              },
              "durationMs": {
                "type": "integer",
                "minimum": 0,
                "maximum": 86400000,
                "format": "int64",
                "description": "列表行耗时（毫秒，缺省 0）"
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/trace-stats/query",
    "summary": "查询对话统计卡片",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        },
        "userId": {
          "type": "string",
          "description": "用户 ID 精确匹配"
        },
        "oneidAliasId": {
          "type": "string",
          "description": "OneID alias ID（控制台「用户ID」）。与 userId 互斥。纯空白视为未传，不触发互斥。已不是本企业成员的也算未命中。命中后按 WorkBuddy userId 筛选，出参 userId 为 WB 用户 UUID。未命中返回空结果并带 invalidOneidAliasIds。企业未接入 OneID 返回业务码 10118。"
        },
        "traceId": {
          "type": "string",
          "description": "Trace ID 精确匹配"
        },
        "sessionId": {
          "type": "string",
          "description": "会话 ID 精确匹配"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/sessions/query",
    "summary": "查询会话列表",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "page": {
          "type": "integer",
          "default": 1,
          "minimum": 1,
          "description": "页码（从 1 开始）"
        },
        "pageSize": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 50,
          "description": "每页大小，最大 50"
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        },
        "userId": {
          "type": "string",
          "description": "用户 ID 精确匹配"
        },
        "oneidAliasId": {
          "type": "string",
          "description": "OneID alias ID（控制台「用户ID」）。与 userId 互斥。纯空白视为未传，不触发互斥。已不是本企业成员的也算未命中。命中后按 WorkBuddy userId 筛选，出参 userId 为 WB 用户 UUID。未命中返回空结果并带 invalidOneidAliasIds。企业未接入 OneID 返回业务码 10118。"
        },
        "sessionId": {
          "type": "string",
          "description": "会话 ID 精确匹配"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/metric-summary/query",
    "summary": "查询指标汇总",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range",
        "metrics"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "metrics": {
          "type": "array",
          "maxItems": 20,
          "minItems": 1,
          "description": "指标名列表（白名单校验，见接口说明）",
          "items": {
            "type": "string"
          }
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/metric-trend/query",
    "summary": "查询指标时序",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range",
        "metrics"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "metrics": {
          "type": "array",
          "maxItems": 20,
          "minItems": 1,
          "description": "指标名列表（白名单同「查询指标汇总」）",
          "items": {
            "type": "string"
          }
        },
        "groupBy": {
          "type": "string",
          "enum": [
            "tapm.instance.key",
            "genai.request.model",
            "genai.response.model",
            "gen_ai.tool.name",
            "gen_ai.agent.name"
          ],
          "description": "分组维度（缺省为单序列；不支持 department）"
        },
        "granularity": {
          "type": "string",
          "enum": [
            "1m",
            "5m",
            "1h",
            "1d",
            "auto"
          ],
          "default": "auto",
          "description": "分桶粒度（非法值按 auto 处理）"
        },
        "filters": {
          "type": "array",
          "maxItems": 10,
          "description": "自定义过滤条件（key / op 白名单校验，见接口说明）",
          "items": {
            "type": "object",
            "required": [
              "key",
              "op",
              "value"
            ],
            "properties": {
              "key": {
                "type": "string",
                "enum": [
                  "gen_ai.agent.name",
                  "gen_ai.tool.name",
                  "genai.response.model",
                  "min_start_time_expr"
                ],
                "description": "过滤键（不支持 user.id）"
              },
              "op": {
                "type": "string",
                "enum": [
                  "=",
                  "in",
                  ">=",
                  "<="
                ],
                "description": "操作符"
              },
              "value": {
                "type": "string",
                "description": "过滤值（in 为逗号拼接多值）"
              }
            }
          }
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/observability/metric-records/query",
    "summary": "查询指标聚合记录",
    "group": "可观测",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "range",
        "metrics"
      ],
      "properties": {
        "range": {
          "type": "object",
          "required": [
            "start",
            "end"
          ],
          "properties": {
            "start": {
              "type": "integer",
              "format": "int64",
              "description": "开始时间（Unix 秒，不早于当前时间前 30 天；单次跨度不超过 7 天）"
            },
            "end": {
              "type": "integer",
              "format": "int64",
              "description": "结束时间（Unix 秒）"
            }
          }
        },
        "metrics": {
          "type": "array",
          "maxItems": 20,
          "minItems": 1,
          "description": "指标名列表（白名单同「查询指标汇总」）",
          "items": {
            "type": "string"
          }
        },
        "groupBy": {
          "type": "string",
          "enum": [
            "tapm.instance.key",
            "genai.request.model",
            "genai.response.model",
            "gen_ai.tool.name",
            "gen_ai.agent.name"
          ],
          "description": "分组维度（缺省 = 整窗聚合）"
        },
        "limit": {
          "type": "integer",
          "default": 10,
          "minimum": 1,
          "maximum": 100,
          "description": "TopN 条数（仅分组聚合有意义）"
        },
        "orderBy": {
          "type": "object",
          "description": "TopN 排序",
          "properties": {
            "key": {
              "type": "string",
              "description": "排序指标名（白名单）"
            },
            "order": {
              "type": "string",
              "enum": [
                "asc",
                "desc"
              ],
              "default": "desc",
              "description": "排序方向"
            }
          }
        },
        "productScene": {
          "type": "string",
          "description": "业务场景精确匹配"
        },
        "agentScene": {
          "type": "string",
          "description": "应用名称精确匹配"
        },
        "taskScene": {
          "type": "string",
          "description": "任务场景精确匹配"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/resources/overview",
    "summary": "查询企业资源额度概览",
    "group": "资源管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "企业 ID",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors",
    "summary": "查询连接器列表",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "source",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string",
          "enum": [
            "all",
            "builtin",
            "custom"
          ],
          "default": "all"
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string",
          "maxLength": 100
        }
      },
      {
        "name": "status",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string",
          "enum": [
            "active",
            "disabled"
          ]
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 1,
          "minimum": 1
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 500
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors",
    "summary": "创建自建连接器",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name",
        "authType"
      ],
      "properties": {
        "name": {
          "type": "string",
          "maxLength": 64
        },
        "displayName": {
          "type": "string",
          "maxLength": 255
        },
        "description": {
          "type": "string",
          "maxLength": 4000
        },
        "iconUrl": {
          "type": "string",
          "maxLength": 1024
        },
        "prompt": {
          "type": "string",
          "maxLength": 8000
        },
        "authType": {
          "type": "string",
          "enum": [
            "oauth2_code",
            "api_key",
            "bearer_token",
            "mcp_oauth"
          ]
        },
        "credential": {
          "type": "object",
          "description": "凭证写入；按连接器 authType 只填对应字段，未填字段保持原值。",
          "properties": {
            "clientId": {
              "type": "string",
              "maxLength": 512
            },
            "clientSecret": {
              "type": "string",
              "maxLength": 2048,
              "description": "OAuth2 Client Secret，只写不读"
            },
            "authorizeUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "tokenUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "scopes": {
              "type": "string",
              "maxLength": 2048
            },
            "redirectUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "apiKey": {
              "type": "string",
              "maxLength": 4096,
              "description": "API Key，只写不读"
            },
            "apiKeyHeaderName": {
              "type": "string",
              "maxLength": 255
            },
            "apiKeyKeyPrefix": {
              "type": "string",
              "maxLength": 255
            },
            "bearerToken": {
              "type": "string",
              "maxLength": 4096,
              "description": "静态 Bearer Token，只写不读"
            }
          }
        },
        "mcp": {
          "type": "object",
          "required": [
            "enabled"
          ],
          "properties": {
            "enabled": {
              "type": "boolean"
            },
            "serverName": {
              "type": "string",
              "maxLength": 255
            },
            "path": {
              "type": "string",
              "maxLength": 1024
            },
            "transport": {
              "type": "string",
              "enum": [
                "http",
                "sse",
                "streamable_http"
              ]
            }
          }
        },
        "gateway": {
          "type": "object",
          "properties": {
            "moduleName": {
              "type": "string",
              "maxLength": 255,
              "description": "为空时默认使用连接器 name"
            },
            "upstreamHost": {
              "type": "string",
              "maxLength": 1024
            },
            "proto": {
              "type": "string",
              "maxLength": 32
            },
            "pathPrefix": {
              "type": "string",
              "maxLength": 1024
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/oauth-redirect-url",
    "summary": "查询 OAuth 回调地址",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "query",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/batch-toggle",
    "summary": "批量启用 / 禁用连接器",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "items",
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "items": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "object",
            "required": [
              "connectorRef"
            ],
            "properties": {
              "connectorRef": {
                "type": "string"
              },
              "source": {
                "type": "string",
                "enum": [
                  "builtin",
                  "custom"
                ]
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}",
    "summary": "查询自建连接器详情",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/update",
    "summary": "更新自建连接器",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "displayName": {
          "type": "string",
          "maxLength": 255
        },
        "description": {
          "type": "string",
          "maxLength": 4000
        },
        "iconUrl": {
          "type": "string",
          "maxLength": 1024
        },
        "prompt": {
          "type": "string",
          "maxLength": 8000
        },
        "credential": {
          "type": "object",
          "description": "凭证写入；按连接器 authType 只填对应字段，未填字段保持原值。",
          "properties": {
            "clientId": {
              "type": "string",
              "maxLength": 512
            },
            "clientSecret": {
              "type": "string",
              "maxLength": 2048,
              "description": "OAuth2 Client Secret，只写不读"
            },
            "authorizeUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "tokenUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "scopes": {
              "type": "string",
              "maxLength": 2048
            },
            "redirectUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "apiKey": {
              "type": "string",
              "maxLength": 4096,
              "description": "API Key，只写不读"
            },
            "apiKeyHeaderName": {
              "type": "string",
              "maxLength": 255
            },
            "apiKeyKeyPrefix": {
              "type": "string",
              "maxLength": 255
            },
            "bearerToken": {
              "type": "string",
              "maxLength": 4096,
              "description": "静态 Bearer Token，只写不读"
            }
          }
        },
        "mcp": {
          "type": "object",
          "required": [
            "enabled"
          ],
          "properties": {
            "enabled": {
              "type": "boolean"
            },
            "serverName": {
              "type": "string",
              "maxLength": 255
            },
            "path": {
              "type": "string",
              "maxLength": 1024
            },
            "transport": {
              "type": "string",
              "enum": [
                "http",
                "sse",
                "streamable_http"
              ]
            }
          }
        },
        "gateway": {
          "type": "object",
          "properties": {
            "moduleName": {
              "type": "string",
              "maxLength": 255,
              "description": "为空时默认使用连接器 name"
            },
            "upstreamHost": {
              "type": "string",
              "maxLength": 1024
            },
            "proto": {
              "type": "string",
              "maxLength": 32
            },
            "pathPrefix": {
              "type": "string",
              "maxLength": 1024
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/delete",
    "summary": "删除自建连接器",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/toggle",
    "summary": "启用 / 禁用连接器",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "enabled"
      ],
      "properties": {
        "enabled": {
          "type": "boolean"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/visibility",
    "summary": "查询连接器可见范围",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/visibility",
    "summary": "设置连接器可见范围",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "visibilityType"
      ],
      "properties": {
        "visibilityType": {
          "type": "string",
          "enum": [
            "all",
            "scope_list"
          ]
        },
        "scopes": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "type": "object",
            "required": [
              "scopeType"
            ],
            "properties": {
              "scopeType": {
                "type": "string",
                "enum": [
                  "user",
                  "department",
                  "group"
                ]
              },
              "scopeId": {
                "type": "string",
                "maxLength": 100
              },
              "scopeName": {
                "type": "string",
                "maxLength": 255
              },
              "unionId": {
                "type": "string",
                "maxLength": 255,
                "description": "企微融合 union_id（可选）"
              },
              "openUserId": {
                "type": "string",
                "maxLength": 255
              },
              "openPartyId": {
                "type": "string",
                "maxLength": 255
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/credential",
    "summary": "查询认证配置",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/credential/update",
    "summary": "更新 / 轮换凭证",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "credential"
      ],
      "properties": {
        "credential": {
          "type": "object",
          "description": "凭证写入；按连接器 authType 只填对应字段，未填字段保持原值。",
          "properties": {
            "clientId": {
              "type": "string",
              "maxLength": 512
            },
            "clientSecret": {
              "type": "string",
              "maxLength": 2048,
              "description": "OAuth2 Client Secret，只写不读"
            },
            "authorizeUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "tokenUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "scopes": {
              "type": "string",
              "maxLength": 2048
            },
            "redirectUrl": {
              "type": "string",
              "maxLength": 1024
            },
            "apiKey": {
              "type": "string",
              "maxLength": 4096,
              "description": "API Key，只写不读"
            },
            "apiKeyHeaderName": {
              "type": "string",
              "maxLength": 255
            },
            "apiKeyKeyPrefix": {
              "type": "string",
              "maxLength": 255
            },
            "bearerToken": {
              "type": "string",
              "maxLength": 4096,
              "description": "静态 Bearer Token，只写不读"
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/mcp",
    "summary": "查询 MCP 服务端配置",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/mcp/update",
    "summary": "更新 MCP 服务端配置",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "mcp"
      ],
      "properties": {
        "mcp": {
          "type": "object",
          "required": [
            "enabled"
          ],
          "properties": {
            "enabled": {
              "type": "boolean"
            },
            "serverName": {
              "type": "string",
              "maxLength": 255
            },
            "path": {
              "type": "string",
              "maxLength": 1024
            },
            "transport": {
              "type": "string",
              "enum": [
                "http",
                "sse",
                "streamable_http"
              ]
            }
          }
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connectors/{connectorRef}/gateway",
    "summary": "查询 Gateway 网关配置",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "connectorRef",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies",
    "summary": "查询下发策略列表",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "keyword",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string",
          "maxLength": 100
        }
      },
      {
        "name": "policyType",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "string",
          "enum": [
            "allow",
            "deny"
          ]
        }
      },
      {
        "name": "pageNum",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 1,
          "minimum": 1
        }
      },
      {
        "name": "pageSize",
        "in": "query",
        "required": false,
        "description": "",
        "schema": {
          "type": "integer",
          "default": 20,
          "minimum": 1,
          "maximum": 200
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies",
    "summary": "新建下发策略",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "required": [
        "name",
        "policyType",
        "items",
        "scopes"
      ],
      "properties": {
        "name": {
          "type": "string",
          "maxLength": 100
        },
        "policyType": {
          "type": "string",
          "enum": [
            "allow",
            "deny"
          ]
        },
        "items": {
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "object",
            "required": [
              "connectorRef"
            ],
            "properties": {
              "connectorRef": {
                "type": "string",
                "maxLength": 64,
                "description": "连接器标识（内置为 connectorId，自建为 registry name）"
              },
              "itemName": {
                "type": "string",
                "maxLength": 255
              }
            }
          }
        },
        "scopes": {
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "object",
            "required": [
              "scopeType"
            ],
            "properties": {
              "scopeType": {
                "type": "string",
                "enum": [
                  "user",
                  "department"
                ]
              },
              "scopeId": {
                "type": "string",
                "maxLength": 100,
                "description": "scopeType=user 时为 userID，可留空改用 oneidAliasId"
              },
              "scopeName": {
                "type": "string",
                "maxLength": 255
              },
              "unionId": {
                "type": "string",
                "maxLength": 255
              },
              "openUserId": {
                "type": "string",
                "maxLength": 255
              },
              "openPartyId": {
                "type": "string",
                "maxLength": 255
              },
              "oneidAliasId": {
                "type": "string",
                "maxLength": 255,
                "description": "OneID 企业成员 alias，仅 scopeType=user 可用"
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies/permission/query",
    "summary": "查询成员最终生效的连接器权限",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "userId": {
          "type": "string",
          "maxLength": 255
        },
        "oneidAliasId": {
          "type": "string",
          "maxLength": 255
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies/{policyId}",
    "summary": "查询下发策略详情",
    "group": "连接器管理",
    "multipart": false,
    "readonly": true,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "policyId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {}
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies/{policyId}/update",
    "summary": "更新下发策略",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "policyId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "maxLength": 100
        },
        "policyType": {
          "type": "string",
          "enum": [
            "allow",
            "deny"
          ]
        },
        "items": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "connectorRef"
            ],
            "properties": {
              "connectorRef": {
                "type": "string",
                "maxLength": 64,
                "description": "连接器标识（内置为 connectorId，自建为 registry name）"
              },
              "itemName": {
                "type": "string",
                "maxLength": 255
              }
            }
          }
        },
        "scopes": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "scopeType"
            ],
            "properties": {
              "scopeType": {
                "type": "string",
                "enum": [
                  "user",
                  "department"
                ]
              },
              "scopeId": {
                "type": "string",
                "maxLength": 100,
                "description": "scopeType=user 时为 userID，可留空改用 oneidAliasId"
              },
              "scopeName": {
                "type": "string",
                "maxLength": 255
              },
              "unionId": {
                "type": "string",
                "maxLength": 255
              },
              "openUserId": {
                "type": "string",
                "maxLength": 255
              },
              "openPartyId": {
                "type": "string",
                "maxLength": 255
              },
              "oneidAliasId": {
                "type": "string",
                "maxLength": 255,
                "description": "OneID 企业成员 alias，仅 scopeType=user 可用"
              }
            }
          }
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/enterprises/{enterpriseId}/openapi/connector-policies/{policyId}/delete",
    "summary": "删除下发策略",
    "group": "连接器管理",
    "multipart": false,
    "readonly": false,
    "parameters": [
      {
        "name": "enterpriseId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "string"
        }
      },
      {
        "name": "policyId",
        "in": "path",
        "required": true,
        "description": "",
        "schema": {
          "type": "integer",
          "format": "int64"
        }
      }
    ],
    "requestSchema": {}
  }
]
