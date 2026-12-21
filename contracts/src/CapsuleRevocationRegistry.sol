// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CapsuleRevocationRegistry
 * @notice Records irrevocable revocations of Task Capsule commitments.
 */
contract CapsuleRevocationRegistry {
    struct RevocationRecord {
        address revokedBy;
        uint64 revokedAt;
        bytes32 reasonHash;
        bool exists;
    }

    address public owner;
    mapping(address => bool) public revokers;
    mapping(bytes32 => RevocationRecord) private _revocations;

    event CapsuleRevoked(
        bytes32 indexed capsuleId,
        address indexed revokedBy,
        bytes32 reasonHash,
        uint64 revokedAt
    );
    event RevokerUpdated(address indexed account, bool allowed);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotAuthorized();
    error AlreadyRevoked();
    error InvalidInput();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    modifier onlyRevoker() {
        if (msg.sender != owner && !revokers[msg.sender]) revert NotAuthorized();
        _;
    }

    constructor() {
        owner = msg.sender;
        revokers[msg.sender] = true;
        emit RevokerUpdated(msg.sender, true);
    }

    function setRevoker(address account, bool allowed) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        revokers[account] = allowed;
        emit RevokerUpdated(account, allowed);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function revokeCapsule(bytes32 capsuleId, address revokedBy, bytes32 reasonHash) external onlyRevoker {
        if (capsuleId == bytes32(0)) revert InvalidInput();
        if (_revocations[capsuleId].exists) revert AlreadyRevoked();
        address by = revokedBy == address(0) ? msg.sender : revokedBy;
        uint64 nowTs = uint64(block.timestamp);
        _revocations[capsuleId] = RevocationRecord({revokedBy: by, revokedAt: nowTs, reasonHash: reasonHash, exists: true});
        emit CapsuleRevoked(capsuleId, by, reasonHash, nowTs);
    }

    function isRevoked(bytes32 capsuleId) external view returns (bool) {
        return _revocations[capsuleId].exists;
    }

    function getRevocation(bytes32 capsuleId) external view returns (RevocationRecord memory) {
        return _revocations[capsuleId];
    }
}
