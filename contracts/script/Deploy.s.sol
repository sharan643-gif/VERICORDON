// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/TaskCapsuleRegistry.sol";
import "../src/CapsuleRevocationRegistry.sol";
import "../src/ReceiptAnchor.sol";

interface Vm {
    function startBroadcast() external;
    function stopBroadcast() external;
}

/**
 * Deploy script. Run with:
 *   forge script script/Deploy.s.sol:Deploy --rpc-url $RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
 * The node wrapper scripts/contracts.mjs parses broadcast/Deploy.s.sol/<chainId>/run-latest.json
 * and writes the deployment addresses to data/deployments.local.json.
 */
contract Deploy {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (TaskCapsuleRegistry registry, CapsuleRevocationRegistry revocationRegistry, ReceiptAnchor receiptAnchor) {
        vm.startBroadcast();
        registry = new TaskCapsuleRegistry();
        revocationRegistry = new CapsuleRevocationRegistry();
        receiptAnchor = new ReceiptAnchor();
        vm.stopBroadcast();
    }
}
