// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title TaskCapsuleRegistry
 * @notice Anchors Task Capsule commitments (hashes only) with the issuing identity,
 *         bound policy hash and expiry. No personal data or arguments are stored.
 */
contract TaskCapsuleRegistry {
    struct CapsuleRecord {
        bytes32 payloadHash;
        address issuer;
        bytes32 issuerKeyId;
        bytes32 policyHash;
        uint64 expiresAt;
        uint64 registeredAt;
        bool exists;
    }

    address public owner;
    mapping(address => bool) public registrars;
    mapping(bytes32 => CapsuleRecord) private _capsules;

    event CapsuleRegistered(
        bytes32 indexed capsuleId,
        bytes32 indexed payloadHash,
        address indexed issuer,
        bytes32 issuerKeyId,
        bytes32 policyHash,
        uint64 expiresAt,
        uint64 registeredAt
    );
    event RegistrarUpdated(address indexed account, bool allowed);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotAuthorized();
    error AlreadyRegistered();
    error InvalidInput();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    modifier onlyRegistrar() {
        if (msg.sender != owner && !registrars[msg.sender]) revert NotAuthorized();
        _;
    }

    constructor() {
        owner = msg.sender;
        registrars[msg.sender] = true;
        emit RegistrarUpdated(msg.sender, true);
    }

    function setRegistrar(address account, bool allowed) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        registrars[account] = allowed;
        emit RegistrarUpdated(account, allowed);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /**
     * @notice Register a Task Capsule commitment. Only hashes and minimal metadata.
     * @param capsuleId   bytes32 commitment of the capsule id (sha256 of the id string)
     * @param payloadHash sha256 of the canonical signed capsule payload
     * @param issuer      address of the relayer / issuing wallet
     * @param issuerKeyId commitment of the issuing key id
     * @param policyHash  sha256 hash of the Rego policy source bound to the capsule
     * @param expiresAt   unix expiry timestamp
     */
    function registerCapsule(
        bytes32 capsuleId,
        bytes32 payloadHash,
        address issuer,
        bytes32 issuerKeyId,
        bytes32 policyHash,
        uint64 expiresAt
    ) external onlyRegistrar {
        if (capsuleId == bytes32(0) || payloadHash == bytes32(0) || policyHash == bytes32(0) || issuerKeyId == bytes32(0)) {
            revert InvalidInput();
        }
        if (_capsules[capsuleId].exists) revert AlreadyRegistered();
        uint64 nowTs = uint64(block.timestamp);
        _capsules[capsuleId] = CapsuleRecord({
            payloadHash: payloadHash,
            issuer: issuer,
            issuerKeyId: issuerKeyId,
            policyHash: policyHash,
            expiresAt: expiresAt,
            registeredAt: nowTs,
            exists: true
        });
        emit CapsuleRegistered(capsuleId, payloadHash, issuer, issuerKeyId, policyHash, expiresAt, nowTs);
    }

    function getCapsule(bytes32 capsuleId) external view returns (CapsuleRecord memory) {
        return _capsules[capsuleId];
    }

    function isRegistered(bytes32 capsuleId) external view returns (bool) {
        return _capsules[capsuleId].exists;
    }
}
