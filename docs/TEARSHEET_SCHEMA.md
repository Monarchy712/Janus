```json
{ "$schema": "https://json-schema.org/draft/2020-12/schema", "$id": "janus.tearsheet/0.1", "type": "object",
  "required": ["schema","tool","tape","runs","comparison","labels","hashes"],
  "properties": {
    "schema": {"const": "janus.tearsheet/0.1"},
    "tool": {"type":"object","required":["version","gitCommit","forgeVersion","solc","v4CorePin"]},
    "tape": {"type":"object","required":["chainId","poolManager","poolId","fromBlock","toBlock","fromBlockHash","toBlockHash","events","tapeHash"],
      "properties":{"refPrice":{"type":"object","properties":{"source":{"type":"string"},"sha256":{"type":"string"}}}}},
    "runs": {"type":"array","items":{"type":"object","required":["id","hook","strategy","config","fidelity","metrics"],"properties":{
      "hook":{"type":"object","required":["name","runtimeCodehash","buildInfoHash","address","permissions","constructorArgs"]},
      "strategy":{"type":"object","required":["name","runtimeCodehash","buildInfoHash","params"]},
      "config":{"type":"object","required":["mode","budget0","budget1","gasPriceWei","benchFrom","configHash"]},
      "fidelity":{"type":"object","required":["exactIn","exactOut","limit","zeroMove","ambiguous","fail","checkpointMismatches"]},
      "metrics":{"type":"object","additionalProperties":{"type":"object","required":["value","unit","label"],
        "properties":{"value":{"type":"string"},"unit":{"type":"string"},"label":{"enum":["EXACT","ESTIMATED","REANCHORING"]}}}}}}},
    "comparison": {"type":"object","required":["baselineRunId","headline","decomposition"]},
    "labels": {"type":"object","required":["counterfactual","backgroundLiquidityExogenous","referencePriceEndogenous"]},
    "hashes": {"type":"object","required":["canonicalTearsheetHash"]} } }
```

**Canonical hash.** keccak256 over the JSON with sorted keys, no whitespace and all numbers as strings, excluding `hashes` and `createdAt`. Each report records both the runtime codehash and the Foundry build-info hash, because compiler metadata changes alter deployed bytes.
