#language: en
Feature: Login

Scenario: Open
	Given I open the app

Scenario Outline: Roles
	Given role <role>

Examples:
	| role |
	| a |
