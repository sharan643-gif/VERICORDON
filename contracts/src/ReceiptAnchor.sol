// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title ReceiptAnchor
 * @notice Publishes Merkle roots of batches of signed execution receipts.
 *         Leaves are sha256(canonical receipt body). Parent nodes are
 *         sha256(left || right) over raw 32-byte values with sorted pairs.
 *         Only hashes and sequence boundaries are stored on-chain.
 */
contract ReceiptAnchor {
    struct Batch {
        bytes32 merkleRoot;
        bytes32 orgId;
        uint64 fromSeq;
        uint64 toSeq;
        uint64 leafCount;
        uint64 anchoredAt;
        address submitter;
        bool exists;
    }

    address public owner;
    mapping(address => bool) public anchorers;
    mapping(bytes32 => Batch) private _batches;

    event BatchAnchored(
        bytes32 indexed batchId,
        bytes32 indexed orgId,
        bytes32 merkleRoot,
        uint64 fromSeq,
        uint64 toSeq,
        uint64 leafCount,
        uint64 anchoredAt
    );
    event AnchorerUpdated(address indexed account, bool allowed);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotAuthorized();
    error AlreadyAnchored();
    error InvalidInput();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    modifier onlyAnchorer() {
        if (msg.sender != owner && !anchorers[msg.sender]) revert NotAuthorized();
        _;
    }

    constructor() {
        owner = msg.sender;
        anchorers[msg.sender] = true;
        emit AnchorerUpdated(msg.sender, true);
    }

    function setAnchorer(address account, bool allowed) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        anchorers[account] = allowed;
        emit AnchorerUpdated(account, allowed);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function anchorBatch(
        bytes32 batchId,
        bytes32 merkleRoot,
        bytes32 orgId,
        uint64 fromSeq,
        uint64 toSeq,
        uint64 leafCount
    ) external onlyAnchorer {
        if (batchId == bytes32(0) || merkleRoot == bytes32(0) || orgId == bytes32(0) || leafCount == 0) revert InvalidInput();
        if (toSeq < fromSeq) revert InvalidInput();
        if (_batches[batchId].exists) revert AlreadyAnchored();
        uint64 nowTs = uint64(block.timestamp);
        _batches[batchId] = Batch({
            merkleRoot: merkleRoot,
            orgId: orgId,
            fromSeq: fromSeq,
            toSeq: toSeq,
            leafCount: leafCount,
            anchoredAt: nowTs,
            submitter: msg.sender,
            exists: true
        });
        emit BatchAnchored(batchId, orgId, merkleRoot, fromSeq, toSeq, leafCount, nowTs);
    }

    function getBatch(bytes32 batchId) external view returns (Batch memory) {
        return _batches[batchId];
    }

    function hasAnchored(bytes32 batchId) external view returns (bool) {
        return _batches[batchId].exists;
    }

    /// @notice Hash a sorted pair of nodes (matches the off-chain Merkle implementation).
    function hashPair(bytes32 a, bytes32 b) public pure returns (bytes32) {
        return a <= b ? sha256(abi.encodePacked(a, b)) : sha256(abi.encodePacked(b, a));
    }

    /**
     * @notice Verify a Merkle inclusion proof for a leaf in an anchored batch.
     * @param batchId anchored batch id
     * @param leaf    sha256(canonical receipt body)
     * @param proof   sibling hashes from leaf level to root
     */
    function verifyLeaf(bytes32 batchId, bytes32 leaf, bytes32[] calldata proof) external view returns (bool) {
        Batch storage b = _batches[batchId];
        if (!b.exists) return false;
        bytes32 computed = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            computed = hashPair(computed, proof[i]);
        }
        return computed == b.merkleRoot;
    }
}
