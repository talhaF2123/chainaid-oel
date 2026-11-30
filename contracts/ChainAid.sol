// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ChainAid - a small donation platform for the OEL.
// Anyone can open a fundraising campaign with a goal and a deadline.
// If the goal is reached the owner withdraws the money, if not the donors
// can take their own ETH back after the deadline.

contract ChainAid {

    struct Campaign {
        address payable owner;
        string title;
        string description;
        uint256 goal;        // in wei
        uint256 deadline;    // unix time
        uint256 raised;
        uint256 donorCount;
        bool withdrawn;
    }

    address public admin;
    uint256 public campaignCount;
    uint256 public totalRaised;

    mapping(uint256 => Campaign) public campaigns;
    // campaign id => donor => amount given
    mapping(uint256 => mapping(address => uint256)) public donations;

    bool private locked;

    event CampaignCreated(uint256 indexed id, address indexed owner, string title, uint256 goal, uint256 deadline);
    event DonationReceived(uint256 indexed id, address indexed donor, uint256 amount, string note);
    event FundsWithdrawn(uint256 indexed id, address indexed owner, uint256 amount);
    event Refunded(uint256 indexed id, address indexed donor, uint256 amount);

    modifier noReentry() {
        require(!locked, "Busy, try again");
        locked = true;
        _;
        locked = false;
    }

    modifier validId(uint256 _id) {
        require(_id > 0 && _id <= campaignCount, "No such campaign");
        _;
    }

    constructor() {
        admin = msg.sender;
    }

    function createCampaign(
        string memory _title,
        string memory _description,
        uint256 _goal,
        uint256 _minutes
    ) external returns (uint256) {
        require(bytes(_title).length > 0, "Title is empty");
        require(_goal > 0, "Goal must be above zero");
        // minutes instead of days so the refund case can be tested in class
        require(_minutes > 0 && _minutes <= 90 days / 1 minutes, "Duration must be 1 min to 90 days");

        campaignCount++;
        Campaign storage c = campaigns[campaignCount];
        c.owner = payable(msg.sender);
        c.title = _title;
        c.description = _description;
        c.goal = _goal;
        c.deadline = block.timestamp + (_minutes * 1 minutes);

        emit CampaignCreated(campaignCount, msg.sender, _title, _goal, c.deadline);
        return campaignCount;
    }

    function donate(uint256 _id, string memory _note) external payable validId(_id) {
        Campaign storage c = campaigns[_id];
        require(block.timestamp < c.deadline, "Campaign has ended");
        require(!c.withdrawn, "Funds already withdrawn");
        require(msg.value > 0, "Send some ETH");

        if (donations[_id][msg.sender] == 0) {
            c.donorCount++;
        }
        donations[_id][msg.sender] += msg.value;
        c.raised += msg.value;
        totalRaised += msg.value;

        emit DonationReceived(_id, msg.sender, msg.value, _note);
    }

    // owner can take the money once the goal is hit (no need to wait for deadline)
    function withdraw(uint256 _id) external validId(_id) noReentry {
        Campaign storage c = campaigns[_id];
        require(msg.sender == c.owner, "Only campaign owner");
        require(c.raised >= c.goal, "Goal not reached yet");
        require(!c.withdrawn, "Already withdrawn");

        c.withdrawn = true;   // state first, transfer after
        uint256 amount = c.raised;

        (bool ok, ) = c.owner.call{value: amount}("");
        require(ok, "Transfer failed");

        emit FundsWithdrawn(_id, c.owner, amount);
    }

    // donors get their ETH back if the deadline passed and goal was missed
    function refund(uint256 _id) external validId(_id) noReentry {
        Campaign storage c = campaigns[_id];
        require(block.timestamp >= c.deadline, "Campaign still running");
        require(c.raised < c.goal, "Goal was reached, no refunds");

        uint256 amount = donations[_id][msg.sender];
        require(amount > 0, "Nothing to refund");

        donations[_id][msg.sender] = 0;
        c.raised -= amount;

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "Refund failed");

        emit Refunded(_id, msg.sender, amount);
    }

    function getCampaign(uint256 _id) external view validId(_id) returns (Campaign memory) {
        return campaigns[_id];
    }

    function isActive(uint256 _id) external view validId(_id) returns (bool) {
        Campaign storage c = campaigns[_id];
        return block.timestamp < c.deadline && !c.withdrawn;
    }

    function myDonation(uint256 _id) external view returns (uint256) {
        return donations[_id][msg.sender];
    }

    // block plain transfers so money is always linked to a campaign
    receive() external payable {
        revert("Use donate()");
    }
}
