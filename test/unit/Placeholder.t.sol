// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {StrategyHarness} from "../StrategyHarness.sol";

/// @notice ADR-020: the harness's placeholder addresses equal the CLI's (cli/test/hookargs.test.ts) and are replaced
///         word by word in TS-encoded constructor args.
contract PlaceholderTest is StrategyHarness {
    function test_placeholders_matchCli() public pure {
        assertEq(_placeholder("manager"), uint256(uint160(0x52Daee964969763eFD384CC0Df2aE51FFDa21745)));
        assertEq(_placeholder("curator"), uint256(uint160(0x12dF2962972f226df3a8578b633F29253E55FD1a)));
        assertEq(_placeholder("backgroundRouter"), uint256(uint160(0x87770a8595632aE00529c582Bc5d9c1593c80FED)));
        assertEq(_placeholder("strategyRouter"), uint256(uint160(0x0cBfa05234B113D32011831E4D2a9bB67E88F981)));
    }

    function test_fillPlaceholders_replacesWords() public {
        manager = IPoolManager(address(0x1111));
        address[] memory routers = new address[](2);
        routers[0] = address(0xB6);
        routers[1] = address(0x57);
        address[] memory ph = new address[](2);
        ph[0] = address(uint160(_placeholder("backgroundRouter")));
        ph[1] = address(uint160(_placeholder("strategyRouter")));
        bytes memory tpl =
            abi.encode(address(uint160(_placeholder("manager"))), uint24(2500), ph, address(uint160(_placeholder("curator"))));
        bytes memory got = _fillPlaceholders(tpl, routers);
        assertEq(keccak256(got), keccak256(abi.encode(address(0x1111), uint24(2500), routers, address(this))));
    }
}
