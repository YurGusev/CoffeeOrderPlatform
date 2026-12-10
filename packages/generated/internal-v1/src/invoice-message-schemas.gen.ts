// This file is auto-generated from canonical contracts/schemas events and their dependencies.

export const invoiceMessageSchemas = {
  "https://coffeeorderplatform.local/contracts/schemas/common/identifiers.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/common/identifiers.v1.schema.json",
    "title": "CoffeeOrderPlatform common identifiers v1",
    "$defs": {
      "CustomerRef": {
        "type": "string",
        "pattern": "^cus_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "AddressRef": {
        "type": "string",
        "pattern": "^adr_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "ChannelLinkRef": {
        "type": "string",
        "pattern": "^chl_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "AuditRef": {
        "type": "string",
        "pattern": "^aud_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "ProductRef": {
        "type": "string",
        "pattern": "^prd_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "VariantRef": {
        "type": "string",
        "pattern": "^var_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "OfferRef": {
        "type": "string",
        "pattern": "^off_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "SnapshotRef": {
        "type": "string",
        "pattern": "^snp_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "QuoteRef": {
        "type": "string",
        "pattern": "^prq_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "OrderRef": {
        "type": "string",
        "pattern": "^ord_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "ItemRef": {
        "type": "string",
        "pattern": "^itm_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "MessageId": {
        "type": "string",
        "pattern": "^msg_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "OperationRef": {
        "type": "string",
        "pattern": "^op_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "SupplierRef": {
        "type": "string",
        "pattern": "^sup_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "AttemptRef": {
        "type": "string",
        "pattern": "^att_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "PolicyVersionRef": {
        "type": "string",
        "pattern": "^pvr_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "CartScopeRef": {
        "type": "string",
        "const": "aroma-primary"
      },
      "Version": {
        "type": "string",
        "pattern": "^(0|[1-9][0-9]*)$"
      },
      "UUID": {
        "$ref": "#/$defs/Uuid"
      },
      "Uuid": {
        "type": "string",
        "pattern": "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"
      }
    }
  },
  "https://coffeeorderplatform.local/contracts/schemas/common/invoice-identifiers.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/common/invoice-identifiers.v1.schema.json",
    "title": "CoffeeOrderPlatform invoice identifiers v1",
    "$defs": {
      "InvoiceRef": {
        "type": "string",
        "pattern": "^inv_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "AllocationRef": {
        "type": "string",
        "pattern": "^alc_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "ArtifactRef": {
        "type": "string",
        "pattern": "^art_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "WholesaleOrderRef": {
        "type": "string",
        "pattern": "^who_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "WholesaleLineRef": {
        "type": "string",
        "pattern": "^whl_[0-9A-HJKMNP-TV-Z]{26}$"
      },
      "ProfileName": {
        "type": "string",
        "pattern": "^[a-z][a-z0-9-]{0,63}$"
      },
      "AllocationStatus": {
        "type": "string",
        "enum": [
          "Pending",
          "Review",
          "Applied"
        ]
      },
      "AllocationManifestSchemaVersion": {
        "type": "string",
        "const": "1"
      },
      "ArtifactByteSize": {
        "type": "string",
        "pattern": "^[1-9][0-9]*$"
      },
      "Sequence": {
        "type": "string",
        "pattern": "^[1-9][0-9]*$"
      }
    }
  },
  "https://coffeeorderplatform.local/contracts/schemas/common/message-envelope.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/common/message-envelope.v1.schema.json",
    "title": "CoffeeOrderPlatform message envelope v1",
    "$defs": {
      "Aggregate": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "type",
          "ref",
          "version"
        ],
        "properties": {
          "type": {
            "type": "string",
            "pattern": "^[A-Za-z][A-Za-z0-9._-]{0,63}$"
          },
          "ref": {
            "type": "string",
            "minLength": 1,
            "maxLength": 128
          },
          "version": {
            "$ref": "identifiers.v1.schema.json#/$defs/Version"
          }
        }
      },
      "MessageEnvelope": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "envelopeVersion",
          "messageId",
          "messageType",
          "occurredAt",
          "producer",
          "correlationId",
          "causationId",
          "traceparent",
          "aggregate",
          "payload"
        ],
        "properties": {
          "envelopeVersion": {
            "type": "string",
            "const": "1"
          },
          "messageId": {
            "$ref": "identifiers.v1.schema.json#/$defs/MessageId"
          },
          "messageType": {
            "type": "string",
            "pattern": "^[A-Za-z][A-Za-z0-9]+\\.v[1-9][0-9]*$"
          },
          "occurredAt": {
            "$ref": "money-version-time.v1.schema.json#/$defs/Timestamp"
          },
          "producer": {
            "type": "string",
            "pattern": "^[a-z][a-z0-9-]{0,63}$"
          },
          "correlationId": {
            "$ref": "identifiers.v1.schema.json#/$defs/Uuid"
          },
          "causationId": {
            "anyOf": [
              {
                "$ref": "identifiers.v1.schema.json#/$defs/MessageId"
              },
              {
                "type": "null"
              }
            ]
          },
          "traceparent": {
            "$ref": "money-version-time.v1.schema.json#/$defs/Traceparent"
          },
          "aggregate": {
            "$ref": "#/$defs/Aggregate"
          },
          "payload": {}
        }
      }
    }
  },
  "https://coffeeorderplatform.local/contracts/schemas/common/money-version-time.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/common/money-version-time.v1.schema.json",
    "title": "CoffeeOrderPlatform common money, quantity and time v1",
    "$defs": {
      "MoneyMinor": {
        "type": "string",
        "pattern": "^-?(0|[1-9][0-9]*)$"
      },
      "Revision": {
        "$ref": "identifiers.v1.schema.json#/$defs/Version"
      },
      "QuantityDecimal": {
        "type": "string",
        "pattern": "^(?:[1-9][0-9]{0,5})(?:\\.[0-9]{1,3})?$|^0\\.(?!0{1,3}$)[0-9]{1,3}$"
      },
      "QuantityMilli": {
        "type": "string",
        "pattern": "^(0|[1-9][0-9]*)$"
      },
      "ProviderQuantity": {
        "type": "string",
        "pattern": "^(?:[1-9][0-9]*)(?:\\.[0-9]+)?$|^0\\.(?!0+$)[0-9]+$"
      },
      "HashSha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "Hash": {
        "$ref": "#/$defs/HashSha256"
      },
      "Timestamp": {
        "type": "string",
        "format": "date-time",
        "pattern": "^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\\.[0-9]+)?Z$"
      },
      "Currency": {
        "type": "string",
        "const": "RUB"
      },
      "Traceparent": {
        "allOf": [
          {
            "type": "string",
            "pattern": "^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$"
          },
          {
            "not": {
              "type": "string",
              "pattern": "^ff-"
            }
          },
          {
            "not": {
              "type": "string",
              "pattern": "^[0-9a-f]{2}-0{32}-"
            }
          },
          {
            "not": {
              "type": "string",
              "pattern": "^[0-9a-f]{2}-[0-9a-f]{32}-0{16}-"
            }
          }
        ]
      }
    }
  },
  "https://coffeeorderplatform.local/contracts/schemas/events/invoice-materialization-requested.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/events/invoice-materialization-requested.v1.schema.json",
    "title": "InvoiceMaterializationRequested.v1",
    "allOf": [
      {
        "$ref": "../common/message-envelope.v1.schema.json#/$defs/MessageEnvelope"
      },
      {
        "type": "object",
        "required": [
          "messageType",
          "producer",
          "aggregate",
          "payload"
        ],
        "properties": {
          "messageType": {
            "const": "InvoiceMaterializationRequested.v1"
          },
          "producer": {
            "const": "orders-checkout-worker"
          },
          "aggregate": {
            "allOf": [
              {
                "$ref": "../common/message-envelope.v1.schema.json#/$defs/Aggregate"
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "const": "CheckoutSnapshot"
                  },
                  "ref": {
                    "$ref": "../common/identifiers.v1.schema.json#/$defs/SnapshotRef"
                  }
                }
              }
            ]
          },
          "payload": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "invoiceOperationRef",
              "checkoutSnapshotRef",
              "wholesaleSnapshotRef",
              "profileName",
              "checkoutVersion",
              "convergenceProofHash",
              "currency",
              "allocationManifest",
              "wholesaleOrderSnapshot"
            ],
            "properties": {
              "invoiceOperationRef": {
                "$ref": "../common/identifiers.v1.schema.json#/$defs/OperationRef"
              },
              "checkoutSnapshotRef": {
                "$ref": "../common/identifiers.v1.schema.json#/$defs/SnapshotRef"
              },
              "wholesaleSnapshotRef": {
                "$ref": "../common/identifiers.v1.schema.json#/$defs/SnapshotRef"
              },
              "profileName": {
                "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/ProfileName"
              },
              "checkoutVersion": {
                "$ref": "../common/identifiers.v1.schema.json#/$defs/Version"
              },
              "convergenceProofHash": {
                "$ref": "../common/money-version-time.v1.schema.json#/$defs/Hash"
              },
              "currency": {
                "$ref": "../common/money-version-time.v1.schema.json#/$defs/Currency"
              },
              "allocationManifest": {
                "type": "object",
                "additionalProperties": false,
                "required": [
                  "artifactRef",
                  "sha256",
                  "byteSize",
                  "schemaVersion"
                ],
                "properties": {
                  "artifactRef": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/ArtifactRef"
                  },
                  "sha256": {
                    "$ref": "../common/money-version-time.v1.schema.json#/$defs/Hash"
                  },
                  "byteSize": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/ArtifactByteSize"
                  },
                  "schemaVersion": {
                    "type": "integer",
                    "const": 1
                  }
                }
              },
              "wholesaleOrderSnapshot": {
                "type": "object",
                "additionalProperties": false,
                "required": [
                  "wholesaleOrderRef",
                  "observedAtUtc"
                ],
                "properties": {
                  "wholesaleOrderRef": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/WholesaleOrderRef"
                  },
                  "wholesaleOrderNumber": {
                    "type": [
                      "string",
                      "null"
                    ],
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "observedAtUtc": {
                    "$ref": "../common/money-version-time.v1.schema.json#/$defs/Timestamp"
                  }
                }
              }
            }
          }
        }
      }
    ]
  },
  "https://coffeeorderplatform.local/contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json",
    "title": "InvoiceOrderAllocationsChanged.v1",
    "allOf": [
      {
        "$ref": "../common/message-envelope.v1.schema.json#/$defs/MessageEnvelope"
      },
      {
        "type": "object",
        "required": [
          "messageType",
          "producer",
          "aggregate",
          "payload"
        ],
        "properties": {
          "messageType": {
            "const": "InvoiceOrderAllocationsChanged.v1"
          },
          "producer": {
            "const": "invoices-command-handler"
          },
          "aggregate": {
            "allOf": [
              {
                "$ref": "../common/message-envelope.v1.schema.json#/$defs/Aggregate"
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "const": "Invoice"
                  },
                  "ref": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/InvoiceRef"
                  },
                  "version": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/Sequence"
                  }
                }
              }
            ]
          },
          "payload": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "invoiceRef",
              "sequence",
              "allocations"
            ],
            "properties": {
              "invoiceRef": {
                "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/InvoiceRef"
              },
              "sequence": {
                "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/Sequence"
              },
              "allocations": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "orderRef",
                    "orderItemRef",
                    "allocationRef",
                    "quantity",
                    "allocatedMinor",
                    "currency",
                    "allocationStatus"
                  ],
                  "properties": {
                    "orderRef": {
                      "$ref": "../common/identifiers.v1.schema.json#/$defs/OrderRef"
                    },
                    "orderItemRef": {
                      "$ref": "../common/identifiers.v1.schema.json#/$defs/ItemRef"
                    },
                    "allocationRef": {
                      "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/AllocationRef"
                    },
                    "quantity": {
                      "$ref": "../common/money-version-time.v1.schema.json#/$defs/QuantityDecimal"
                    },
                    "allocatedMinor": {
                      "anyOf": [
                        {
                          "$ref": "../common/money-version-time.v1.schema.json#/$defs/MoneyMinor"
                        },
                        {
                          "type": "null"
                        }
                      ]
                    },
                    "currency": {
                      "$ref": "../common/money-version-time.v1.schema.json#/$defs/Currency"
                    },
                    "allocationStatus": {
                      "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/AllocationStatus"
                    }
                  },
                  "allOf": [
                    {
                      "if": {
                        "type": "object",
                        "properties": {
                          "allocationStatus": {
                            "const": "Applied"
                          }
                        },
                        "required": [
                          "allocationStatus"
                        ]
                      },
                      "then": {
                        "type": "object",
                        "properties": {
                          "allocatedMinor": {
                            "$ref": "../common/money-version-time.v1.schema.json#/$defs/MoneyMinor"
                          }
                        }
                      },
                      "else": {
                        "type": "object",
                        "properties": {
                          "allocatedMinor": {
                            "type": "null"
                          }
                        }
                      }
                    }
                  ]
                },
                "minItems": 1
              }
            }
          }
        }
      }
    ]
  },
  "https://coffeeorderplatform.local/contracts/schemas/events/invoice-order-allocations-changed.v2.schema.json": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://coffeeorderplatform.local/contracts/schemas/events/invoice-order-allocations-changed.v2.schema.json",
    "title": "InvoiceOrderAllocationsChanged.v2",
    "allOf": [
      {
        "$ref": "../common/message-envelope.v1.schema.json#/$defs/MessageEnvelope"
      },
      {
        "type": "object",
        "required": [
          "messageType",
          "producer",
          "aggregate",
          "payload"
        ],
        "properties": {
          "messageType": {
            "const": "InvoiceOrderAllocationsChanged.v2"
          },
          "producer": {
            "const": "invoices-command-handler"
          },
          "aggregate": {
            "allOf": [
              {
                "$ref": "../common/message-envelope.v1.schema.json#/$defs/Aggregate"
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "const": "Invoice"
                  },
                  "ref": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/InvoiceRef"
                  },
                  "version": {
                    "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/Sequence"
                  }
                }
              }
            ]
          },
          "payload": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "invoiceRef",
              "schemaVersion",
              "sequence",
              "allocations"
            ],
            "properties": {
              "invoiceRef": {
                "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/InvoiceRef"
              },
              "schemaVersion": {
                "const": "2"
              },
              "sequence": {
                "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/Sequence"
              },
              "allocations": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "orderRef",
                    "orderItemRef",
                    "allocationRef",
                    "quantity",
                    "allocatedMinor",
                    "currency",
                    "allocationStatus"
                  ],
                  "properties": {
                    "orderRef": {
                      "$ref": "../common/identifiers.v1.schema.json#/$defs/OrderRef"
                    },
                    "orderItemRef": {
                      "$ref": "../common/identifiers.v1.schema.json#/$defs/ItemRef"
                    },
                    "allocationRef": {
                      "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/AllocationRef"
                    },
                    "quantity": {
                      "$ref": "../common/money-version-time.v1.schema.json#/$defs/QuantityDecimal"
                    },
                    "allocatedMinor": {
                      "anyOf": [
                        {
                          "$ref": "../common/money-version-time.v1.schema.json#/$defs/MoneyMinor"
                        },
                        {
                          "type": "null"
                        }
                      ]
                    },
                    "currency": {
                      "$ref": "../common/money-version-time.v1.schema.json#/$defs/Currency"
                    },
                    "allocationStatus": {
                      "$ref": "../common/invoice-identifiers.v1.schema.json#/$defs/AllocationStatus"
                    }
                  },
                  "allOf": [
                    {
                      "if": {
                        "type": "object",
                        "properties": {
                          "allocationStatus": {
                            "const": "Applied"
                          }
                        },
                        "required": [
                          "allocationStatus"
                        ]
                      },
                      "then": {
                        "type": "object",
                        "properties": {
                          "allocatedMinor": {
                            "$ref": "../common/money-version-time.v1.schema.json#/$defs/MoneyMinor"
                          }
                        }
                      },
                      "else": {
                        "type": "object",
                        "properties": {
                          "allocatedMinor": {
                            "type": "null"
                          }
                        }
                      }
                    }
                  ]
                },
                "minItems": 0
              }
            }
          }
        }
      }
    ]
  }
} as const;
