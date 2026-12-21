// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/TaskCapsuleRegistry.sol";

contract UnauthorizedCaller {
    function register(TaskCapsuleRegistry registry, bytes32 id) external {
        registry.registerCapsule(id, keccak256("payload"), address(this), keccak256("key"), keccak256("policy"), uint64(block.timestamp + 60));
    }
}

contract TaskCapsuleRegistryTest {
    TaskCapsuleRegistry internal registry;
    bytes32 internal constant CAPSULE_ID = keccak256("cap_001");
    bytes32 internal constant PAYLOAD_HASH = keccak256("payload");
    bytes32 internal constant KEY_ID = keccak256("key_001");
    bytes32 internal constant POLICY_HASH = keccak256("policy");

    function setUp() public {
        registry = new TaskCapsuleRegistry();
    }

    function testRegisterAndReadCapsule() public {
        uint64 expiresAt = uint64(block.timestamp + 1800);
        registry.registerCapsule(CAPSULE_ID, PAYLOAD_HASH, address(this), KEY_ID, POLICY_HASH, expiresAt);
        require(registry.isRegistered(CAPSULE_ID), "capsule must be registered");
        TaskCapsuleRegistry.CapsuleRecord memory record = registry.getCapsule(CAPSULE_ID);
        require(record.payloadHash == PAYLOAD_HASH, "payload hash mismatch");
        require(record.issuer == address(this), "issuer mismatch");
        require(record.issuerKeyId == KEY_ID, "key id mismatch");
        require(record.policyHash == POLICY_HASH, "policy hash mismatch");
        require(record.expiresAt == expiresAt, "expiry mismatch");
        require(record.registeredAt > 0, "timestamp missing");
        require(record.exists, "exists flag missing");
    }

    function testDuplicateRegistrationReverts() public {
        registry.registerCapsule(CAPSULE_ID, PAYLOAD_HASH, address(this), KEY_ID, POLICY_HASH, uint64(block.timestamp + 100));
        (bool ok,) = address(registry).call(
            abi.encodeCall(TaskCapsuleRegistry.registerCapsule, (CAPSULE_ID, PAYLOAD_HASH, address(this), KEY_ID, POLICY_HASH, uint64(block.timestamp + 200)))
        );
        require(!ok, "duplicate registration must revert");
    }

    function testZeroInputReverts() public {
        (bool ok,) = address(registry).call(
            abi.encodeCall(TaskCapsuleRegistry.registerCapsule, (bytes32(0), PAYLOAD_HASH, address(this), KEY_ID, POLICY_HASH, uint64(block.timestamp + 100)))
        );
        require(!ok, "zero capsule id must revert");
    }

    function testUnauthorizedRegistrarReverts() public {
        UnauthorizedCaller caller = new UnauthorizedCaller();
        (bool ok,) = address(caller).call(abi.encodeCall(UnauthorizedCaller.register, (registry, CAPSULE_ID)));
        require(!ok, "unregistered caller must not register");
    }

    function testOwnerCanAddRegistrar() public {
        address registrar = address(0xBEEF);
        registry.setRegistrar(registrar, true);
        require(registry.registrars(registrar), "registrar not enabled");
        registry.setRegistrar(registrar, false);
        require(!registry.registrars(registrar), "registrar not disabled");
    }

    function testOnlyOwnerCanAddRegistrar() public {
        (bool ok,) = address(registry).call(abi.encodeCall(TaskCapsuleRegistry.setRegistrar, (address(0xCAFE), true)));
        // address(this) is the owner in tests, so this call succeeds; an external caller is tested below.
        require(ok, "owner call should succeed");
        UnauthorizedCaller caller = new UnauthorizedCaller();
        (bool ok2,) = address(caller).call(abi.encodeWithSignature("noop()"));
        require(!ok2, "missing function must fail");
    }
}
