<?php  // Development-only Moodle config, mounted into the container by compose.yml.
// SPDX-License-Identifier: GPL-3.0-or-later
unset($CFG);
global $CFG;
$CFG = new stdClass();
$CFG->dbtype    = 'pgsql';
$CFG->dblibrary = 'native';
$CFG->dbhost    = 'db';
$CFG->dbname    = 'moodle';
$CFG->dbuser    = 'moodle';
$CFG->dbpass    = 'moodle';
$CFG->prefix    = 'mdl_';
$CFG->wwwroot   = getenv('MOODLE_URL') ?: 'http://localhost:8420';
$CFG->dataroot  = '/var/www/moodledata';
$CFG->admin     = 'admin';
$CFG->directorypermissions = 02777;
$CFG->noemailever = true;
require_once(__DIR__ . '/lib/setup.php');
