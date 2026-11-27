// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

contract MockTokenTest is Test {
    MockToken t;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    function setUp() public {
        t = new MockToken("Wrapped BTC", "WBTC", 8);
    }

    function test_metadata() public view {
        assertEq(t.name(), "Wrapped BTC");
        assertEq(t.symbol(), "WBTC");
        assertEq(t.decimals(), 8);
        assertEq(t.totalSupply(), 0);
    }

    function test_mint_and_transfer() public {
        t.mint(alice, 100);
        assertEq(t.balanceOf(alice), 100);
        assertEq(t.totalSupply(), 100);
        vm.prank(alice);
        assertTrue(t.transfer(bob, 40));
        assertEq(t.balanceOf(alice), 60);
        assertEq(t.balanceOf(bob), 40);
        assertEq(t.totalSupply(), 100);
    }

    function test_transfer_insufficientBalance_reverts() public {
        t.mint(alice, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockToken.InsufficientBalance.selector, alice, 1, 2));
        t.transfer(bob, 2);
    }

    function test_approve_transferFrom() public {
        t.mint(alice, 100);
        vm.prank(alice);
        t.approve(address(this), 30);
        assertTrue(t.transferFrom(alice, bob, 30));
        assertEq(t.allowance(alice, address(this)), 0);
        assertEq(t.balanceOf(bob), 30);
        vm.expectRevert(abi.encodeWithSelector(MockToken.InsufficientAllowance.selector, address(this), 0, 1));
        t.transferFrom(alice, bob, 1);
    }

    function test_infiniteAllowance_notDecreased() public {
        t.mint(alice, 100);
        vm.prank(alice);
        t.approve(address(this), type(uint256).max);
        t.transferFrom(alice, bob, 50);
        assertEq(t.allowance(alice, address(this)), type(uint256).max);
    }

    function test_zeroAddress_reverts() public {
        vm.expectRevert(MockToken.ZeroAddress.selector);
        t.mint(address(0), 1);
        t.mint(alice, 1);
        vm.prank(alice);
        vm.expectRevert(MockToken.ZeroAddress.selector);
        t.transfer(address(0), 1);
    }

    function test_deployCodeTo_fixedAddress() public {
        address where = 0x0555E30da8f98308EdB960aa94C0Db47230d2B9c;
        deployCodeTo("MockToken.sol:MockToken", abi.encode("Wrapped BTC", "WBTC", uint8(8)), where);
        MockToken w = MockToken(where);
        assertEq(w.symbol(), "WBTC");
        assertEq(w.decimals(), 8);
        w.mint(alice, 5);
        assertEq(w.balanceOf(alice), 5);
    }

    function testFuzz_mint_transfer_conserves(uint128 a, uint128 b) public {
        t.mint(alice, a);
        vm.assume(b <= a);
        vm.prank(alice);
        t.transfer(bob, b);
        assertEq(t.balanceOf(alice) + t.balanceOf(bob), t.totalSupply());
    }
}
