// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Meta {
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
    function decimals() external view returns (uint8);
}
interface ILadder { function threatLevel() external view returns (uint256); }

/// @title QuantumFuse
/// @notice A 1:1 wrapper (qTSLA for TSLA, ...) that behaves like any ERC-20 until the Kanari ladder shows a broken
///         rung at or above `threshold`. Then the fuse blows, for good: an ECDSA signature alone can no longer move a
///         single unit. Moving a balance takes a secret whose hash the holder registered while keys were still safe.
/// @dev After the fuse: (1) anyone posts commitMove(keccak(owner, secret, to, amount, toUnderlying, nextLock, salt));
///      (2) at least `delay` blocks later, revealMove opens it and checks keccak(secret) == lockOf[owner];
///      (3) for `window` blocks a reveal backed by an earlier commit replaces it; (4) execute() applies it and sets
///      lockOf[owner] = nextLock, so the now-public secret is spent. A quantum attacker holding the private key but
///      not the secret cannot make a commit that opens; copying the secret from a reveal makes a commit that is later.
///      Holders who never registered a lock are frozen after the fuse (version 1 has no recovery path).
contract QuantumFuse {
    string public name; string public symbol; uint8 public immutable decimals;
    IERC20Meta public immutable underlying;
    ILadder public immutable ladder;
    uint256 public immutable threshold;
    uint256 public immutable delay;
    uint256 public immutable window;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bytes32) public lockOf;

    bool public blown; uint64 public blownAt; uint256 public blownLevel;

    struct Move { address to; uint256 amount; bool toUnderlying; bytes32 nextLock; uint64 commitBlock; uint64 readyBlock; }
    mapping(bytes32 => uint256) public commitBlock;
    mapping(address => Move) public pending;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event LockSet(address indexed owner, bytes32 lock);
    event Blown(uint256 level, uint256 at);
    event MoveCommitted(bytes32 indexed h, uint256 blockNumber);
    event MoveQueued(address indexed owner, address to, uint256 amount, bool toUnderlying, uint256 commitBlock, uint256 readyBlock);
    event MoveExecuted(address indexed owner, address to, uint256 amount, bool toUnderlying);

    constructor(IERC20Meta underlying_, ILadder ladder_, uint256 threshold_, uint256 delay_, uint256 window_, string memory name_, string memory symbol_) {
        require(window_ > delay_, "window");
        underlying = underlying_; ladder = ladder_; threshold = threshold_; delay = delay_; window = window_;
        decimals = underlying_.decimals(); name = name_; symbol = symbol_;
    }

    // ---------------- before the fuse: a normal ERC-20 ----------------
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; emit Approval(msg.sender, s, v); return true; }
    function transfer(address to, uint256 v) external returns (bool) { _move(msg.sender, to, v); return true; }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) { require(a >= v, "allowance"); allowance[f][msg.sender] = a - v; }
        _move(f, to, v); return true;
    }
    function _move(address f, address to, uint256 v) internal {
        require(!blown, "fuse blown: use commitMove");
        require(to != address(0) && balanceOf[f] >= v, "balance");
        balanceOf[f] -= v; balanceOf[to] += v; emit Transfer(f, to, v);
    }

    function wrap(uint256 v) external {
        require(!blown, "fuse blown");
        require(underlying.transferFrom(msg.sender, address(this), v), "transfer");
        balanceOf[msg.sender] += v; totalSupply += v; emit Transfer(address(0), msg.sender, v);
    }
    function unwrap(uint256 v) external {
        require(!blown, "fuse blown: use commitMove");
        require(balanceOf[msg.sender] >= v, "balance");
        balanceOf[msg.sender] -= v; totalSupply -= v; emit Transfer(msg.sender, address(0), v);
        require(underlying.transfer(msg.sender, v), "transfer");
    }
    /// @notice lock = keccak256(abi.encode(secret)). Can be changed until the fuse blows.
    function setLock(bytes32 lock) external {
        require(!blown, "fuse blown");
        lockOf[msg.sender] = lock; emit LockSet(msg.sender, lock);
    }

    // ---------------- the fuse ----------------
    function blow() external {
        require(!blown, "blown");
        uint256 lvl = ladder.threatLevel();
        require(lvl >= threshold, "ladder below threshold");
        blown = true; blownAt = uint64(block.timestamp); blownLevel = lvl;
        emit Blown(lvl, block.timestamp);
    }

    // ---------------- after the fuse: commit, delay, reveal ----------------
    function moveHash(address owner, bytes32 secret, address to, uint256 amount, bool toUnderlying, bytes32 nextLock, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(owner, secret, to, amount, toUnderlying, nextLock, salt));
    }
    function commitMove(bytes32 h) external {
        require(blown, "not blown");
        if (commitBlock[h] == 0) { commitBlock[h] = block.number; emit MoveCommitted(h, block.number); }
    }
    function revealMove(address owner, bytes32 secret, address to, uint256 amount, bool toUnderlying, bytes32 nextLock, bytes32 salt) external {
        require(blown, "not blown");
        require(lockOf[owner] != bytes32(0) && keccak256(abi.encode(secret)) == lockOf[owner], "secret");
        uint256 cb = commitBlock[moveHash(owner, secret, to, amount, toUnderlying, nextLock, salt)];
        require(cb != 0 && block.number >= cb + delay, "commit");
        require(toUnderlying || lockOf[to] != bytes32(0), "recipient has no lock");   // else the recipient would be frozen
        Move storage m = pending[owner];
        if (m.commitBlock != 0) require(block.number <= m.readyBlock && cb < m.commitBlock, "later commit");
        pending[owner] = Move(to, amount, toUnderlying, nextLock, uint64(cb), uint64(block.number + window));
        emit MoveQueued(owner, to, amount, toUnderlying, cb, block.number + window);
    }
    function execute(address owner) external {
        Move memory m = pending[owner];
        require(m.commitBlock != 0 && block.number > m.readyBlock, "not ready");
        delete pending[owner];
        if (m.amount > balanceOf[owner]) m.amount = balanceOf[owner];   // never stuck: move what is there
        lockOf[owner] = m.nextLock; emit LockSet(owner, m.nextLock);
        balanceOf[owner] -= m.amount;
        if (m.toUnderlying) { totalSupply -= m.amount; emit Transfer(owner, address(0), m.amount); require(underlying.transfer(m.to, m.amount), "transfer"); }
        else { balanceOf[m.to] += m.amount; emit Transfer(owner, m.to, m.amount); }
        emit MoveExecuted(owner, m.to, m.amount, m.toUnderlying);
    }
}
