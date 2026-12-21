// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/CapsuleRevocationRegistry.sol";

contract UnauthorizedRevoker {
    function revoke(CapsuleRevocationRegistry registry, bytes32 id) external {
        registry.revokeCapsule(id, address(this), keccak256("reason"));
    }
}

contract CapsuleRevocationRegistryTest {
    CapsuleRevocationRegistry internal registry;
    bytes32 internal constant CAPSULE_ID = keccak256("cap_revoke_001");

    function setUp() public {
        registry = new CapsuleRevocationRegistry();
    }

    function testRevokeAndRead() public {
        bytes32 reason = keccak256("revoked by user");
        registry.revokeCapsule(CAPSULE_ID, address(0x1234), reason);
        require(registry.isRevoked(CAPSULE_ID), "must be revoked");
        CapsuleRevocationRegistry.RevocationRecord memory record = registry.getRevocation(CAPSULE_ID);
        require(record.revokedBy == address(0x1234), "revokedBy mismatch");
        require(record.reasonHash == reason, "reason mismatch");
        require(record.revokedAt > 0, "timestamp missing");
    }

    function testRevokeTwiceReverts() public {
        registry.revokeCapsule(CAPSULE_ID, address(0x1234), keccak256("reason"));
        (bool ok,) = address(registry).call(
            abi.encodeCall(CapsuleRevocationRegistry.revokeCapsule, (CAPSULE_ID, address(0x1234), keccak256("reason2")))
        );
        require(!ok, "double revoke must revert");
    }

    function testUnauthorizedRevokerReverts() public {
        UnauthorizedRevoker caller = new UnauthorizedRevoker();
        (bool ok,) = address(caller).call(abi.encodeCall(UnauthorizedRevoker.revoke, (registry, CAPSULE_ID)));
        require(!ok, "unauthorized revoker must fail");
    }

    function testZeroCapsuleIdReverts() public {
        (bool ok,) = address(registry).call(
            abi.encodeCall(CapsuleRevocationRegistry.revokeCapsule, (bytes32(0), address(0x1234), keccak256("reason")))
        );
        require(!ok, "zero id must revert");
    }
}
